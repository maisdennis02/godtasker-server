// Missions by link: the rules for a board's content, kept free of Express and
// Sequelize so they can be unit-tested.
//
// A board is { sender_name, recipient_name, missions: [...] }. Each mission is
// { id, title, note, icon, points, location_lat, location_lng, location_label,
//   done_at, done_note }.
import crypto from 'crypto';

import { MAX_TASK_POINTS } from './points';
import { LOCATION_LABEL_MAX } from './location';

export const MAX_MISSIONS = 10;
export const NAME_MAX = 40;
export const TITLE_MAX = 80;
export const NOTE_MAX = 300;
export const DONE_NOTE_MAX = 200;
export const BOARD_TTL_DAYS = 30;

// The web picks an emoji per id; unknown ids fall back to 'other'.
export const MISSION_ICONS = [
  'errand',
  'shopping',
  'food',
  'delivery',
  'home',
  'repair',
  'car',
  'pet',
  'gift',
  'study',
  'work',
  'health',
  'other',
];

// Public link token (~128 bits) and owner token (~192 bits), URL-safe.
export function newBoardToken() {
  return crypto.randomBytes(16).toString('base64url');
}

export function newOwnerToken() {
  return crypto.randomBytes(24).toString('base64url');
}

export function hashOwnerToken(ownerToken) {
  return crypto.createHash('sha256').update(String(ownerToken)).digest('hex');
}

// Constant-time comparison of a presented owner token against the stored hash.
export function ownerTokenMatches(ownerToken, storedHash) {
  if (typeof ownerToken !== 'string' || !ownerToken || !storedHash) return false;
  const a = Buffer.from(hashOwnerToken(ownerToken), 'hex');
  const b = Buffer.from(String(storedHash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function newMissionId() {
  return crypto.randomBytes(6).toString('base64url');
}

export function expiresFrom(now = new Date()) {
  return new Date(now.getTime() + BOARD_TTL_DAYS * 24 * 60 * 60 * 1000);
}

// Collapse whitespace runs (keeps single newlines in notes) and trim.
export function cleanText(value, max, { multiline = false } = {}) {
  if (typeof value !== 'string') return '';
  let s = value.replace(/\r\n?/g, '\n');
  s = multiline
    ? s.replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n')
    : s.replace(/\s+/g, ' ');
  return s.trim().slice(0, max).trim();
}

function toCoordinate(value, limit) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > limit) return NaN;
  return n;
}

function parsePoints(value) {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX_TASK_POINTS) return NaN;
  return n;
}

// One mission from a request body. Returns { mission } or { error }.
// `previous` (same id, already stored) keeps its done state: only the
// recipient marks a mission done, never an edit by the sender.
export function parseMission(input, previous = null) {
  if (!input || typeof input !== 'object') return { error: 'Invalid mission.' };
  const title = cleanText(input.title, TITLE_MAX);
  if (!title) return { error: 'Every mission needs a title.' };
  const note = cleanText(input.note, NOTE_MAX, { multiline: true }) || null;
  const icon = MISSION_ICONS.includes(input.icon) ? input.icon : 'other';
  const points = parsePoints(input.points);
  if (Number.isNaN(points)) {
    return { error: `Points must be a whole number from 0 to ${MAX_TASK_POINTS}.` };
  }

  const lat = toCoordinate(input.location_lat, 90);
  const lng = toCoordinate(input.location_lng, 180);
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    return { error: 'Invalid location coordinates.' };
  }
  if ((lat === null) !== (lng === null)) {
    return { error: 'Location needs both latitude and longitude.' };
  }
  const label =
    lat === null ? null : cleanText(input.location_label, LOCATION_LABEL_MAX) || null;

  return {
    mission: {
      id: previous ? previous.id : newMissionId(),
      title,
      note,
      icon,
      points,
      location_lat: lat,
      location_lng: lng,
      location_label: label,
      done_at: previous ? previous.done_at || null : null,
      done_note: previous ? previous.done_note || null : null,
    },
  };
}

// A whole board from a create/update body. `existing` is the stored mission
// list on update: incoming missions whose id matches keep their done state,
// unknown ids are treated as new, and stored missions left out are removed.
export function parseBoard(body = {}, existing = []) {
  const senderName = cleanText(body.sender_name, NAME_MAX);
  if (!senderName) return { error: 'Tell us your name.' };
  const recipientName = cleanText(body.recipient_name, NAME_MAX) || null;

  if (!Array.isArray(body.missions) || body.missions.length === 0) {
    return { error: 'Add at least one mission.' };
  }
  if (body.missions.length > MAX_MISSIONS) {
    return { error: `At most ${MAX_MISSIONS} missions per link.` };
  }

  const byId = new Map((existing || []).map(m => [m.id, m]));
  const seen = new Set();
  const missions = [];
  for (const input of body.missions) {
    const id = input && typeof input.id === 'string' ? input.id : null;
    const previous = id && !seen.has(id) ? byId.get(id) || null : null;
    if (previous) seen.add(id);
    const parsed = parseMission(input, previous);
    if (parsed.error) return { error: parsed.error };
    missions.push(parsed.mission);
  }

  return {
    board: { sender_name: senderName, recipient_name: recipientName, missions },
  };
}

// The completion note the recipient may leave ("deixei na portaria").
export function parseDoneNote(value) {
  return cleanText(value, DONE_NOTE_MAX, { multiline: true }) || null;
}

// What anyone with the link sees. Never includes the owner token hash.
export function serializeBoard(board) {
  const missions = Array.isArray(board.missions) ? board.missions : [];
  return {
    token: board.token,
    sender_name: board.sender_name,
    recipient_name: board.recipient_name,
    missions,
    done_count: missions.filter(m => m.done_at).length,
    points_earned: missions
      .filter(m => m.done_at)
      .reduce((sum, m) => sum + (Number(m.points) || 0), 0),
    expires_at: board.expires_at,
    // Sequelize models expose the timestamps as createdAt/updatedAt.
    created_at: board.createdAt ?? board.created_at ?? null,
    updated_at: board.updatedAt ?? board.updated_at ?? null,
  };
}
