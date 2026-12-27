const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMonitor } = require('../../src/lib/monitor');
const { createAuthWatch } = require('../../src/lib/authWatch');
const { alertText } = require('../../src/lib/ownerAlert');
const {
  classifyResend,
  classifyAi,
  classifyStorage,
  classifyPush,
} = require('../../src/lib/serviceChecks');

const HOUR = 60 * 60 * 1000;
const fail = { state: 'fail', reason: 'x' };

function setup() {
  const alerts = [];
  const clock = { t: 1e12 };
  const monitor = createMonitor({ notify: async a => alerts.push(a.state), now: () => clock.t });
  return { alerts, clock, monitor };
}

test('alerts once on failure, again after 24 h, and on recovery', async () => {
  const { alerts, clock, monitor } = setup();
  await monitor.report('email', { state: 'ok' });
  assert.deepEqual(alerts, []);
  await monitor.report('email', fail);
  clock.t += 23 * HOUR;
  await monitor.report('email', fail);
  assert.deepEqual(alerts, ['fail']);
  clock.t += 2 * HOUR;
  await monitor.report('email', fail);
  assert.deepEqual(alerts, ['fail', 'fail']);
  await monitor.report('email', { state: 'ok' });
  await monitor.report('email', { state: 'ok' });
  assert.deepEqual(alerts, ['fail', 'fail', 'ok']);
});

test('an inconclusive check never clears a failure nor raises an alert', async () => {
  const { alerts, monitor } = setup();
  await monitor.run({ ai: async () => { throw new Error('timeout'); } });
  assert.deepEqual(monitor.states(), { ai: 'inconclusive' });
  assert.deepEqual(alerts, []);
  await monitor.report('ai', fail);
  await monitor.report('ai', { state: 'inconclusive' });
  assert.equal(monitor.isFailing('ai'), true);
  assert.deepEqual(monitor.failing(), ['ai']);
});

test('an alert that cannot be delivered does not throw', async () => {
  const monitor = createMonitor({ notify: async () => { throw new Error('mail down'); } });
  await monitor.report('email', fail);
  assert.equal(monitor.isFailing('email'), true);
});

function watchSetup() {
  const seen = [];
  const clock = { t: 1e12 };
  const watch = createAuthWatch((name, r) => seen.push(`${name}:${r.state}`), () => clock.t);
  return { seen, clock, hit: (m, s, n = 1) => { for (let i = 0; i < n; i += 1) watch(m, s); } };
}

test('sign-in watch: refused Google tokens in a row mean our setup broke', () => {
  const { seen, hit } = watchSetup();
  hit('signin_google', 401, 4);
  assert.deepEqual(seen, []);
  hit('signin_google', 401);
  assert.deepEqual(seen, ['signin_google:fail']);
});

test('sign-in watch: wrong passwords and rate limits never alarm, server errors do', () => {
  const { seen, hit } = watchSetup();
  hit('signin_password', 401, 50);
  hit('signin_google', 429, 50);
  assert.deepEqual(seen, []);
  hit('signin_password', 500, 3);
  assert.equal(seen.at(-1), 'signin_password:fail');
});

test('sign-in watch: a success or an hour gone by restarts the count', () => {
  const { seen, clock, hit } = watchSetup();
  hit('signin_apple', 401, 4);
  hit('signin_apple', 200);
  hit('signin_apple', 401, 4);
  clock.t += 2 * HOUR;
  hit('signin_apple', 401, 4);
  assert.deepEqual(seen, ['signin_apple:ok']);
});

test('classifyResend', () => {
  const from = 'LalaTask <no-reply@lalatask.com>';
  const domains = status => ({ data: [{ name: 'lalatask.com', status }] });
  assert.equal(classifyResend(200, domains('verified'), from).state, 'ok');
  assert.equal(classifyResend(200, domains('verified'), 'x@send.lalatask.com').state, 'ok');
  assert.equal(classifyResend(200, domains('failed'), from).state, 'fail');
  assert.equal(classifyResend(200, { data: [] }, from).state, 'fail');
  assert.equal(classifyResend(401, { name: 'restricted_api_key' }, from).state, 'ok');
  assert.equal(classifyResend(403, { name: 'invalid_api_key' }, from).state, 'fail');
  assert.equal(classifyResend(400, { message: 'API key is invalid' }, from).state, 'fail');
  assert.equal(classifyResend(403, null, from).state, 'inconclusive');
  assert.equal(classifyResend(503, null, from).state, 'inconclusive');
});

test('classifyAi, classifyStorage, classifyPush', () => {
  assert.equal(classifyAi({ status: 401 }).state, 'fail');
  assert.equal(classifyAi({ status: 404 }).state, 'fail');
  assert.equal(classifyAi({ status: 400, message: 'Your credit balance is too low' }).state, 'fail');
  assert.equal(classifyAi({ status: 400, message: 'bad schema' }).state, 'inconclusive');
  assert.equal(classifyAi({ status: 529 }).state, 'inconclusive');
  assert.equal(classifyStorage({ name: 'InvalidAccessKeyId' }, false).state, 'fail');
  assert.equal(classifyStorage({ name: 'AccessDenied' }, true).state, 'fail');
  assert.equal(classifyStorage({ name: 'AccessDenied' }, false).state, 'ok');
  assert.equal(classifyStorage({ name: 'NoSuchKey' }, true).state, 'ok');
  assert.equal(classifyStorage({ name: 'TimeoutError' }, true).state, 'inconclusive');
  assert.equal(classifyPush({ code: 'messaging/invalid-argument' }).state, 'ok');
  assert.equal(classifyPush({ code: 'app/invalid-credential' }).service, 'push');
  assert.equal(classifyPush({ code: 'messaging/third-party-auth-error' }).service, 'push_ios');
  assert.equal(classifyPush({ code: 'messaging/server-unavailable' }).state, 'inconclusive');
});

test('alertText names the service, the reason and where to look', () => {
  const { subject, text } = alertText({ service: 'email', state: 'fail', reason: 'chave recusada' });
  assert.match(subject, /E-mail com falha/);
  assert.match(text, /chave recusada[\s\S]*Resend/);
  assert.match(alertText({ service: 'email', state: 'ok' }).subject, /voltou/);
});
