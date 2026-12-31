import { rateLimit } from 'express-rate-limit';

// Limits are env-overridable so the test suite (one process, one IP, hundreds
// of sign-ups) can raise them, and ratelimit.test.js can lower them to prove
// the limiter works. Production keeps the defaults.
const limitFrom = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

// Broad limiter for the whole API — a backstop against abuse/scraping.
// Generous enough not to bother a normal client polling + chatting.
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  limit: limitFrom('API_RATE_LIMIT', 1000), // per IP per window
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Each AI task draft is a paid model call: cap it per signed-in user (mounted
// after the auth gate, so req.userId is set).
export const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: limitFrom('AI_RATE_LIMIT', 30), // per user per window
  keyGenerator: req => `user:${req.userId}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Tight limiter for the unauthenticated auth surface (login + signup).
// This is the endpoint credential-stuffing targets, so it's much stricter.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  limit: limitFrom('AUTH_RATE_LIMIT', 20), // per IP per window
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts, please try again later.' },
});

// Missions by link are public (no account), so creating boards is capped per
// IP: enough for someone trying it out, not for filling the table.
export const missionCreateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: limitFrom('MISSION_CREATE_RATE_LIMIT', 30), // per IP per window
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Edits and ticks on a board: generous for real use, a ceiling for scripts.
export const missionWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  limit: limitFrom('MISSION_WRITE_RATE_LIMIT', 120), // per IP per window
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// "Fill in with AI" on the public missions page: a paid model call with no
// account behind it. Capped per IP, and by a daily ceiling for everyone
// together so a script on many IPs cannot run up the bill.
export const missionDraftLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: limitFrom('MISSION_DRAFT_RATE_LIMIT', 10), // per IP per window
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

export const missionDraftDailyLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 1 day
  limit: limitFrom('MISSION_DRAFT_DAILY_LIMIT', 300), // all IPs together
  keyGenerator: () => 'mission-draft:all',
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Website counters (POST /c): one visitor cannot inflate a page. Over the limit
// the answer is still an empty 204; the count is just dropped.
export const siteCountLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 min
  limit: limitFrom('SITE_COUNT_RATE_LIMIT', 30), // per IP per window
  standardHeaders: false,
  legacyHeaders: false,
  handler: (req, res) => res.status(204).end(),
});
