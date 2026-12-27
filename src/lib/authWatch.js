import AuthEvent from '../app/models/AuthEvent';
import { clientPlatform } from './clientPlatform';
import { monitor } from './health';
import logger from './logger';

const WINDOW_MS = 60 * 60 * 1000;
// Server errors are never the person's fault.
const MAX_ERRORS = 3;
// A wrong password is normal; Google or Apple tokens being refused again and
// again, with nobody getting in, means our setup is broken.
const MAX_REFUSED = 5;
const TOKEN_METHODS = ['signin_google', 'signin_apple'];

// Decides from real attempts whether a way in is broken. Counts restart at
// every success.
export function createAuthWatch(report, now = Date.now) {
  const recent = new Map();
  return (method, status) => {
    if (status < 400) {
      recent.delete(method);
      return report(method, { state: 'ok' });
    }
    if (status === 429) return null; // our own limiter, counted in the table
    const failures = (recent.get(method) || []).filter(f => now() - f.at < WINDOW_MS);
    failures.push({ at: now(), status });
    recent.set(method, failures.slice(-20));

    const errors = failures.filter(f => f.status >= 500).length;
    if (errors >= MAX_ERRORS) {
      return report(method, {
        state: 'fail',
        reason: `${errors} erros do servidor na última hora, sem nenhum sucesso`,
      });
    }
    if (TOKEN_METHODS.includes(method) && failures.length >= MAX_REFUSED) {
      return report(method, {
        state: 'fail',
        reason: `${failures.length} tentativas recusadas na última hora, sem nenhum sucesso`,
      });
    }
    return null;
  };
}

const watch = createAuthWatch(monitor.report);

// Middleware for the sign-in routes: stores one anonymous row per attempt (no
// email, no IP) and feeds the watch. Goes before the rate limiter, so people
// locked out by it are counted too.
export const countAttempt = method => (req, res, next) => {
  res.on('finish', () => {
    AuthEvent.create({
      method,
      status: res.statusCode,
      client: clientPlatform(req.get('user-agent')),
    }).catch(err => logger.error({ err, method }, 'auth event not stored'));
    watch(method, res.statusCode);
  });
  next();
};
