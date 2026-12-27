import logger from './logger';

// Keeps the last known state of everything the app depends on and tells the
// owner when one of them breaks, once a day while it stays broken, and when it
// comes back. States:
//   ok           — proven to work
//   fail         — proven broken (credential refused, setting missing…)
//   inconclusive — could not tell (timeout, 5xx, 429). Never clears a `fail`.
//   off          — not configured, outside production
//   unknown      — not checked yet
const REMIND_MS = 24 * 60 * 60 * 1000;

export function createMonitor({ notify, now = Date.now }) {
  const services = new Map();

  const get = name => {
    if (!services.has(name)) {
      services.set(name, { state: 'unknown', reason: null, alertedAt: 0 });
    }
    return services.get(name);
  };

  // An alert must never break the request or the check that raised it.
  async function send(alert) {
    try {
      await notify(alert);
    } catch (err) {
      logger.error({ err, service: alert.service }, '[monitor] alert not delivered');
    }
  }

  async function report(name, { state, reason = null }) {
    const service = get(name);
    const wasFailing = service.state === 'fail';

    if (state === 'inconclusive') {
      logger.warn({ service: name, reason }, '[monitor] check inconclusive');
      if (!wasFailing) Object.assign(service, { state, reason });
      return;
    }

    Object.assign(service, { state, reason });
    if (state === 'fail') {
      if (wasFailing && now() - service.alertedAt < REMIND_MS) return;
      service.alertedAt = now();
      logger.error({ service: name, reason }, '[monitor] service failing');
      await send({ service: name, state, reason });
    } else if (state === 'ok' && wasFailing) {
      logger.warn({ service: name }, '[monitor] service recovered');
      await send({ service: name, state, reason: null });
    }
  }

  return {
    report,
    isFailing: name => services.get(name)?.state === 'fail',
    states: () =>
      Object.fromEntries([...services].map(([name, { state }]) => [name, state])),
    failing: () =>
      [...services].filter(([, { state }]) => state === 'fail').map(([name]) => name),
    // Runs every check and reports what it found. A check that throws proves
    // nothing about the credential; one that returns nothing had no way to tell.
    async run(checks) {
      await Promise.all(
        Object.entries(checks).map(async ([name, check]) => {
          let result;
          try {
            result = await check();
          } catch (err) {
            result = { state: 'inconclusive', reason: err.message };
          }
          if (result) await report(name, result);
        })
      );
    },
  };
}
