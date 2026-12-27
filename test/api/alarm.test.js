const { test, beforeEach, after } = require('node:test');
const { assert, anon, as, resetDb, createUser, closeDb, stubs } = require('../support/helpers');
const AuthEvent = require('../../src/app/models/AuthEvent').default;
const { monitor } = require('../../src/lib/health');
const { notifyOwner } = require('../../src/lib/ownerAlert');
const { sendPush } = require('../../src/lib/push');
const { checks } = require('../../src/lib/serviceChecks');
const User = require('../../src/app/models/User').default;

const OWNER = 'owner@test.local';
const tick = () => new Promise(r => setTimeout(r, 100));

beforeEach(async () => {
  await resetDb();
  process.env.ALERT_EMAIL = OWNER;
  await createUser({ email: OWNER, notification_token: 'owner-token' });
  await Promise.all(['email', 'ai', 'push', 'push_ios'].map(s => monitor.report(s, { state: 'ok' })));
  stubs.mail.sent.length = 0;
  stubs.fcm.sent.length = 0;
});
after(closeDb);

test('sign-in attempts are stored without anything personal', async () => {
  await anon().post('/sessions').send({ email: 'ghost@test.local', password: 'password123' });
  await anon().post('/sessions').send({ email: OWNER, password: 'password123' });
  await tick();
  const rows = await AuthEvent.findAll({ order: [['status', 'ASC']], raw: true });
  assert.deepEqual(rows.map(r => [r.method, r.status]), [['signin_password', 200], ['signin_password', 401]]);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['client', 'created_at', 'id', 'method', 'status']
    .map(k => (k === 'created_at' && 'createdAt' in rows[0] ? 'createdAt' : k)).sort());
});

test('a failure reaches the owner by email and push, and shows on /health', async () => {
  await monitor.report('email', { state: 'fail', reason: 'chave recusada' });
  assert.equal(stubs.mail.sent[0].to, OWNER);
  assert.equal(stubs.fcm.sent[0].token, 'owner-token');
  const { status, body } = await anon().get('/health');
  assert.equal(status, 200);
  assert.deepEqual(body.failing, ['email']);
  assert.doesNotMatch(JSON.stringify(body), /chave/);
});

test('one alert channel down: the other still delivers', async () => {
  const alert = { service: 'email', state: 'fail', reason: 'x' };
  stubs.mail.failNext = new Error('Resend down');
  assert.equal(await notifyOwner(alert), true);
  assert.equal(stubs.fcm.sent.length, 1);
  stubs.fcm.failNext = new Error('FCM down');
  assert.equal(await notifyOwner(alert), true);
  assert.equal(stubs.mail.sent.length, 1);
});

test('email known to be down: forgot says so, for any address', async () => {
  await monitor.report('email', { state: 'fail', reason: 'x' });
  for (const email of [OWNER, 'ghost@test.local']) {
    assert.equal((await anon().post('/password/forgot').send({ email })).status, 503);
  }
});

test('a refused AI key found by a real draft marks the service at once', async () => {
  const user = await createUser();
  const draft = () => as(user).post('/tasks/draft').send({ text: 'comprar pão', utc_offset_minutes: -180 });
  stubs.ai.next = Object.assign(new Error('invalid x-api-key'), { status: 401 });
  assert.equal((await draft()).status, 502);
  assert.equal(monitor.isFailing('ai'), true);
  const calls = stubs.ai.calls.length;
  assert.equal((await draft()).status, 503);
  assert.equal(stubs.ai.calls.length, calls);
});
const apnsRefused = () =>
  Object.assign(new Error('Invalid APNs credential.'), { code: 'messaging/third-party-auth-error' });

test('a real push Apple refuses raises the alarm; success on that device clears it', async () => {
  stubs.fcm.failNext = apnsRefused();
  assert.equal(await sendPush({ token: 'iphone' }), false);
  assert.deepEqual(monitor.failing(), ['push_ios']);
  assert.match(stubs.mail.sent[0].subject, /iPhone com falha/);

  await sendPush({ token: 'android' });
  assert.equal(monitor.isFailing('push_ios'), true);
  await sendPush({ token: 'iphone' });
  assert.equal(monitor.isFailing('push_ios'), false);
});

test('a dead device is not an outage', async () => {
  stubs.fcm.failNext = Object.assign(new Error('gone'), {
    code: 'messaging/registration-token-not-registered',
  });
  await sendPush({ token: 'old-phone' });
  assert.deepEqual(monitor.failing(), []);
});

test('push_ios check: a silent push to the owner, only when the owner is on an iPhone', async () => {
  assert.equal(await checks.push_ios(), null);
  await User.update({ last_client: 'ios' }, { where: { email: OWNER } });
  assert.equal((await checks.push_ios()).state, 'ok');
  assert.equal(stubs.fcm.sent[0].token, 'owner-token');
  assert.equal(stubs.fcm.sent[0].notification, undefined);
  stubs.fcm.failNext = apnsRefused();
  assert.equal((await checks.push_ios()).state, 'fail');
});
