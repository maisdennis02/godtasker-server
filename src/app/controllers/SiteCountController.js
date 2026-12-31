import User from '../models/User';
import logger from '../../lib/logger';

// Anonymous totals of the public website (POST /c, sent with sendBeacon).
export const PAGES = ['/', '/login', '/beta', '/missao', '/m', '/privacy', '/terms', '/delete-account'];
export const EVENTS = [
  'visit', // one per page load
  'engaged', // same visit, but someone touched the page or stayed 30 s
  'click_signup',
  'click_app',
  'click_mission',
  'mission_created',
  'mission_opened', // by whoever received the link
  'mission_completed', // every mission of the link done
];

// Crawlers that run scripts. WhatsApp and Instagram in-app browsers are people.
const ROBOT = /bot\b|crawl|spider|slurp|headless|lighthouse|curl|wget|python|node-fetch|axios/i;

// "www.Google.com" → "google.com", "dm-1204." → "dm-1204", nothing → "direct".
export function cleanSource(value) {
  if (typeof value !== 'string') return 'direct';
  const source = value
    .slice(0, 200)
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 40)
    .replace(/[._-]+$/, '');
  return source || 'direct';
}

class SiteCountController {
  // Always 204: the page never waits for this nor learns anything from it.
  async store(req, res) {
    // The site is another origin; helmet's same-origin default makes browsers
    // report the beacon as blocked.
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.status(204).end();
    if (ROBOT.test(req.get('user-agent') || '')) return;

    let body;
    try {
      body = JSON.parse(req.body);
    } catch {
      return;
    }
    const { page, event, source } = body || {};
    if (!PAGES.includes(page) || !EVENTS.includes(event)) return;

    try {
      await User.sequelize.query(
        `INSERT INTO site_counts (day, page, source, event, total)
         VALUES ((now() AT TIME ZONE 'America/Sao_Paulo')::date, :page, :source, :event, 1)
         ON CONFLICT (day, page, source, event) DO UPDATE SET total = site_counts.total + 1`,
        { replacements: { page, event, source: cleanSource(source) } }
      );
    } catch (err) {
      logger.error({ err: err.message }, '[site-count] not stored');
    }
  }
}

export default new SiteCountController();
