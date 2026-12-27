import { createMonitor } from './monitor';
import { notifyOwner } from './ownerAlert';
import { checks } from './serviceChecks';
import logger from './logger';

// The app's one monitor: /health reads it, real failures report to it.
export const monitor = createMonitor({ notify: alert => notifyOwner(alert) });

// Hourly, not more often: each round wakes the Neon database.
export function startServiceChecks() {
  const seconds = Number(process.env.HEALTH_CHECK_SECONDS ?? 3600);
  if (!(seconds > 0)) return null;
  if (process.env.NODE_ENV === 'production' && !process.env.ALERT_EMAIL) {
    logger.error('[monitor] ALERT_EMAIL not set: failures will not reach anyone');
  }
  const run = () => monitor.run(checks);
  run();
  const timer = setInterval(run, seconds * 1000);
  timer.unref?.();
  return timer;
}
