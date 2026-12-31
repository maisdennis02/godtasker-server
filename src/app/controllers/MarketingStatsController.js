import { createHash, timingSafeEqual } from 'node:crypto';
import { QueryTypes } from 'sequelize';

import User from '../models/User';

// GET /stats/marketing — totals for the owner's local marketing dashboard. No
// names, emails or ids. Needs `Authorization: Bearer <STATS_TOKEN>`; without
// STATS_TOKEN on the server the route does not exist.
const MIN_TOKEN_LENGTH = 24;

const digest = value => createHash('sha256').update(value).digest();

function allowed(req) {
  const expected = process.env.STATS_TOKEN || '';
  if (expected.length < MIN_TOKEN_LENGTH) return false;
  const given = (req.get('authorization') || '').replace(/^Bearer /, '');
  return timingSafeEqual(digest(given), digest(expected));
}

// Our own accounts (system, store reviewers) plus STATS_EXCLUDE_EMAILS, a
// comma-separated list for the owner's and test accounts.
const excludedEmails = () =>
  (process.env.STATS_EXCLUDE_EMAILS || '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(Boolean);

const OURS = `(lower(u.email) LIKE '%@lalatask.com' OR lower(u.email) IN (:excluded))`;

// sent: gave a task to someone else, in the app or by link (sent_by_link: at
// least one by link). activated: that person finished it.
// returned: sent another one 7 to 14 days after the first; only accounts whose
// first task is 14+ days old (`returnable`) can answer that.
const ACCOUNTS = `
  WITH given AS (
    SELECT requester_id, created_at, end_date, canceled_at, false AS by_link
      FROM tasks
     WHERE assignee_id <> requester_id AND onboarding_step IS NULL
    UNION ALL
    SELECT requester_id, created_at, (missions->0->>'done_at')::timestamptz, canceled_at, true
      FROM mission_boards
     WHERE requester_id IS NOT NULL
  ), sent AS (
    SELECT *, min(created_at) OVER (PARTITION BY requester_id) AS first_at FROM given
  ), sender AS (
    SELECT requester_id,
           bool_or(by_link) AS by_link,
           bool_or(end_date IS NOT NULL AND canceled_at IS NULL) AS activated,
           min(first_at) <= now() - interval '14 days' AS returnable,
           bool_or(created_at >= first_at + interval '7 days'
               AND created_at < first_at + interval '14 days') AS returned
      FROM sent GROUP BY requester_id
  )
  SELECT to_char(u.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day,
         coalesce(nullif(split_part(u.signup_source, ' ', 1), ''), '(unknown)') AS source,
         count(*)::int AS signups,
         count(s.requester_id)::int AS sent,
         count(*) FILTER (WHERE s.by_link)::int AS sent_by_link,
         count(*) FILTER (WHERE s.activated)::int AS activated,
         count(*) FILTER (WHERE s.returnable)::int AS returnable,
         count(*) FILTER (WHERE s.returnable AND s.returned)::int AS returned
    FROM users u LEFT JOIN sender s ON s.requester_id = u.id
   WHERE NOT ${OURS}
   GROUP BY 1, 2 ORDER BY 1, 2`;

const HEARD_FROM = `
  SELECT u.heard_from AS answer, count(*)::int AS total
    FROM users u WHERE u.heard_from IS NOT NULL AND NOT ${OURS}
   GROUP BY 1 ORDER BY 2 DESC`;

const SITE = `
  SELECT to_char(day, 'YYYY-MM-DD') AS day, page, source, event, total
    FROM site_counts ORDER BY day, page, source, event`;

class MarketingStatsController {
  async index(req, res) {
    if (!allowed(req)) return res.status(404).json({ error: 'Not found' });

    const list = excludedEmails();
    const options = {
      type: QueryTypes.SELECT,
      replacements: { excluded: list.length ? list : [''] },
    };
    const db = User.sequelize;
    const [accounts, heardFrom, site, [{ excluded }]] = await Promise.all([
      db.query(ACCOUNTS, options),
      db.query(HEARD_FROM, options),
      db.query(SITE, { type: QueryTypes.SELECT }),
      db.query(`SELECT count(*)::int AS excluded FROM users u WHERE ${OURS}`, options),
    ]);
    res.set('Cache-Control', 'no-store');
    return res.json({ accounts, heard_from: heardFrom, site, excluded_accounts: excluded });
  }
}

export default new MarketingStatsController();
