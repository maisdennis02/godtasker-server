// Tasks sent by link from an account: created and listed by the sender, done
// by anyone with the link, counted as activation.
const { test, beforeEach, after } = require('node:test');
const {
  assert, anon, as, createUser, resetDb, closeDb, stubs, User,
} = require('../support/helpers');
const MissionBoard = require('../../src/app/models/MissionBoard').default;

beforeEach(resetDb);
after(closeDb);

const pause = () => new Promise(resolve => setTimeout(resolve, 150));

async function send(user, body = {}) {
  const res = await as(user)
    .post('/link-tasks')
    .send({ title: 'Comprar pão', recipient_name: 'Bia', ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function tick(task, method = 'put') {
  const { body } = await anon().get(`/missions/${task.token}`);
  const res = await anon()[method](`/missions/${task.token}/items/${body.missions[0].id}/done`)
    .send({ note: 'Na portaria' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

const list = async (user, query) => (await as(user).get(`/link-tasks?${query}`)).body;
const expire = id =>
  MissionBoard.update({ expires_at: new Date(Date.now() - 1000) }, { where: { id } });

test('needs an account, a title and a name', async () => {
  const ana = await createUser();
  assert.equal((await anon().post('/link-tasks').send({ title: 'x' })).status, 401);
  assert.equal((await anon().get('/link-tasks')).status, 401);
  for (const body of [{ title: 'x' }, { recipient_name: 'Bia' }, { title: ' ', recipient_name: 'Bia' }]) {
    assert.equal((await as(ana).post('/link-tasks').send(body)).status, 400);
  }
  assert.equal((await as(ana).get('/link-tasks?scope=toString')).status, 400);
});

test('the link opens without an account and says who sent it, not which account', async () => {
  const ana = await createUser({ first_name: 'Ana' });
  const task = await send(ana);
  const { status, body } = await anon().get(`/missions/${task.token}`);
  assert.equal(status, 200);
  assert.equal(body.sender_name, 'Ana');
  assert.equal(body.recipient_name, 'Bia');
  assert.equal(body.requester_id, undefined);
  assert.equal(body.is_owner, false);
  assert.equal((await anon().delete(`/missions/${task.token}`)).status, 403);
});

test('done: moves to the done list, one push even if ticked twice', async () => {
  const ana = await createUser({ notification_token: 'tok-ana', locale: 'pt-BR' });
  const task = await send(ana);
  await tick(task);
  await pause();
  assert.equal(stubs.fcm.sent.length, 1);
  assert.equal(stubs.fcm.sent[0].token, 'tok-ana');
  assert.equal(stubs.fcm.sent[0].notification.body, 'Bia concluiu: Comprar pão');

  assert.deepEqual(await list(ana, 'scope=open'), []);
  const [done] = await list(ana, 'scope=done');
  assert.equal(done.id, task.id);
  assert.equal(done.done_note, 'Na portaria');
  assert.ok(done.done_at);

  await tick(task, 'delete');
  assert.equal((await list(ana, 'scope=open')).length, 1);
  await tick(task);
  await pause();
  assert.equal(stubs.fcm.sent.length, 1);
});

test('cancel: the link stops working; done tasks cannot be canceled', async () => {
  const ana = await createUser();
  const task = await send(ana);
  assert.equal((await as(ana).put(`/link-tasks/${task.id}/cancel`)).status, 200);
  assert.equal((await anon().get(`/missions/${task.token}`)).status, 404);
  assert.equal((await list(ana, 'scope=canceled')).length, 1);
  assert.equal((await list(ana, 'scope=open')).length, 0);
  assert.equal((await as(ana).put(`/link-tasks/${task.id}/renew`)).status, 400);

  const other = await send(ana);
  await tick(other);
  assert.equal((await as(ana).put(`/link-tasks/${other.id}/cancel`)).status, 400);
});

test('expired: the link dies, the record stays and can be renewed', async () => {
  const ana = await createUser();
  const task = await send(ana);
  await expire(task.id);
  assert.equal((await anon().get(`/missions/${task.token}`)).status, 404);

  // Creating a public board purges expired ones: only those with no account.
  const site = await anon().post('/missions').send({ sender_name: 'Z', missions: [{ title: 'a' }] });
  await MissionBoard.update(
    { expires_at: new Date(0) },
    { where: { token: site.body.board.token } }
  );
  await anon().post('/missions').send({ sender_name: 'Z', missions: [{ title: 'b' }] });
  await pause();
  assert.equal(await MissionBoard.count({ where: { token: site.body.board.token } }), 0);
  assert.equal((await list(ana, 'scope=open')).length, 1);

  const renewed = await as(ana).put(`/link-tasks/${task.id}/renew`);
  assert.equal(renewed.status, 200);
  assert.equal((await anon().get(`/missions/${task.token}`)).status, 200);
});

test('other accounts neither see nor change it', async () => {
  const [ana, eva] = [await createUser(), await createUser()];
  const task = await send(ana);
  assert.deepEqual(await list(eva, 'scope=open'), []);
  assert.deepEqual(await list(eva, 'q=pão'), []);
  assert.equal((await as(eva).put(`/link-tasks/${task.id}/cancel`)).status, 404);
  assert.equal((await as(ana).put('/link-tasks/abc/cancel')).status, 404);
  assert.equal((await as(ana).put('/link-tasks/99999999999/cancel')).status, 404);
});

test('search: title or name, any state, wildcards literal', async () => {
  const ana = await createUser();
  const task = await send(ana);
  await send(ana, { title: 'Pagar 50% da luz', recipient_name: 'Rui' });
  await tick(task);
  assert.equal((await list(ana, `q=${encodeURIComponent('COMPRAR')}`)).length, 1);
  assert.equal((await list(ana, 'q=rui')).length, 1);
  assert.equal((await list(ana, `q=${encodeURIComponent('%')}`)).length, 1);
});

test('goes away with the account', async () => {
  const ana = await createUser();
  const task = await send(ana);
  const res = await as(ana).delete(`/users/${ana.id}`);
  assert.ok(res.status < 300, JSON.stringify(res.body));
  assert.equal(await MissionBoard.count({ where: { id: task.id } }), 0);
});

test('stats: a link task counts as sent and, when done, as activated', async () => {
  process.env.STATS_TOKEN = 'a-long-enough-test-token-123';
  const [ana, bia] = [await createUser(), await createUser()];
  await tick(await send(ana));
  await send(bia);
  const { body } = await anon()
    .get('/stats/marketing')
    .set('Authorization', `Bearer ${process.env.STATS_TOKEN}`);
  const [row] = body.accounts;
  assert.equal(row.signups, 2);
  assert.equal(row.sent, 2);
  assert.equal(row.sent_by_link, 2);
  assert.equal(row.activated, 1);
  assert.equal(await User.count(), 3);
});
