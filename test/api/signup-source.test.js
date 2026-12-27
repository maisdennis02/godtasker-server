const { test, beforeEach, after } = require('node:test');
const { assert, as, anon, resetDb, createUser, closeDb, User } = require('../support/helpers');

beforeEach(resetDb);
after(closeDb);

const account = { user_name: 'nova', email: 'nova@test.local', password: 'password123' };
const signIn = () =>
  anon().post('/sessions').send({ email: account.email, password: account.password });

test('sign-up stores the source and never sends it back', async () => {
  const res = await anon()
    .post('/users')
    .send({ ...account, source: `google.com /missao${'x'.repeat(300)}` });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal('signup_source' in res.body.user, false);
  const stored = await User.findOne({ where: { email: account.email } });
  assert.match(stored.signup_source, /^google\.com \/missao/);
  assert.equal(stored.signup_source.length, 120);
});

test('a source of the wrong type is dropped, not an error', async () => {
  const res = await anon().post('/users').send({ ...account, source: { a: 1 } });
  assert.equal(res.status, 200);
  const stored = await User.findOne({ where: { email: account.email } });
  assert.equal(stored.signup_source, null);
});

test('a new account is asked once how it found us', async () => {
  await anon().post('/users').send(account);
  assert.equal((await signIn()).body.user.ask_heard_from, true);

  const user = await User.findOne({ where: { email: account.email } });
  assert.equal((await as(user).put('/users').send({ heard_from: 'nonsense' })).status, 400);
  assert.equal((await as(user).put('/users').send({ heard_from: 'friend' })).status, 200);
  assert.equal((await user.reload()).heard_from, 'friend');
  assert.equal((await signIn()).body.user.ask_heard_from, false);
});

test('an account older than a week is not asked', async () => {
  const old = await createUser({ email: account.email, password: account.password });
  await User.sequelize.query(
    "UPDATE users SET created_at = now() - interval '8 days' WHERE id = :id",
    { replacements: { id: old.id } }
  );
  assert.equal((await signIn()).body.user.ask_heard_from, false);
});
