// Missions by link: public create/view, owner-only edit and delete, recipient
// ticks, expiry.
const { test, beforeEach, after } = require('node:test');
const { assert, anon, resetDb, closeDb } = require('../support/helpers');
const MissionBoard = require('../../src/app/models/MissionBoard').default;

beforeEach(resetDb);
after(closeDb);

const coffee = {
  title: 'Traz um café',
  note: 'Gelado, por favor',
  icon: 'food',
  points: 3,
  location_lat: -23.5503,
  location_lng: -46.6339,
  location_label: 'Padaria da praça',
};
const shelf = { title: 'Monta a estante', icon: 'home', points: 2 };

async function createBoard(body = {}) {
  const res = await anon()
    .post('/missions')
    .send({ sender_name: 'Ana', recipient_name: 'Rui', missions: [coffee, shelf], ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

test('POST /missions: creates a board and returns the owner token once', async () => {
  const { owner_token: ownerToken, board } = await createBoard();
  assert.ok(ownerToken.length >= 30);
  assert.ok(board.token.length >= 20);
  assert.equal(board.sender_name, 'Ana');
  assert.equal(board.recipient_name, 'Rui');
  assert.equal(board.missions.length, 2);
  assert.equal(board.missions[0].title, 'Traz um café');
  assert.equal(board.missions[0].location_label, 'Padaria da praça');
  assert.equal(board.missions[0].done_at, null);
  assert.equal(board.done_count, 0);
  assert.equal(board.points_earned, 0);
  assert.equal(board.owner_token_hash, undefined);
  assert.ok(!Number.isNaN(Date.parse(board.created_at)), 'created_at is a date');
  assert.ok(!Number.isNaN(Date.parse(board.updated_at)), 'updated_at is a date');

  const row = await MissionBoard.findOne({ where: { token: board.token } });
  assert.notEqual(row.owner_token_hash, ownerToken);
});

test('POST /missions: rejects a board without a name or missions', async () => {
  for (const body of [
    { sender_name: '', missions: [shelf] },
    { sender_name: 'Ana', missions: [] },
    { sender_name: 'Ana', missions: [{ title: '   ' }] },
    { sender_name: 'Ana', missions: Array.from({ length: 11 }, () => shelf) },
    { sender_name: 'Ana', missions: [{ ...shelf, points: 101 }] },
    { sender_name: 'Ana', missions: [{ ...shelf, location_lat: 10 }] },
    { sender_name: 'Ana', missions: [{ ...shelf, location_lat: 91, location_lng: 0 }] },
  ]) {
    const res = await anon().post('/missions').send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

test('POST /missions: trims and caps text, unknown icon becomes other', async () => {
  const { board } = await createBoard({
    sender_name: `  ${'A'.repeat(60)}  `,
    missions: [{ title: `  Compra   pão ${'x'.repeat(100)}`, icon: 'rocket' }],
  });
  assert.equal(board.sender_name.length, 40);
  assert.ok(board.missions[0].title.startsWith('Compra pão'));
  assert.equal(board.missions[0].title.length, 80);
  assert.equal(board.missions[0].icon, 'other');
  assert.equal(board.missions[0].points, 0);
});

test('GET /missions/:token: anyone with the link sees it; is_owner only with the owner token', async () => {
  const { owner_token: ownerToken, board } = await createBoard();
  const asRecipient = await anon().get(`/missions/${board.token}`);
  assert.equal(asRecipient.status, 200);
  assert.equal(asRecipient.body.is_owner, false);
  assert.equal(asRecipient.body.missions.length, 2);

  const asOwner = await anon().get(`/missions/${board.token}`).set('X-Owner-Token', ownerToken);
  assert.equal(asOwner.body.is_owner, true);

  const wrong = await anon().get(`/missions/${board.token}`).set('X-Owner-Token', 'nope');
  assert.equal(wrong.body.is_owner, false);

  const missing = await anon().get('/missions/does-not-exist');
  assert.equal(missing.status, 404);
});

test('PUT .../done: the recipient ticks a mission; points add up; idempotent; undo', async () => {
  const { board } = await createBoard();
  const [first] = board.missions;

  const done = await anon()
    .put(`/missions/${board.token}/items/${first.id}/done`)
    .send({ note: 'Deixei na mesa' });
  assert.equal(done.status, 200);
  const ticked = done.body.missions.find(m => m.id === first.id);
  assert.ok(ticked.done_at);
  assert.equal(ticked.done_note, 'Deixei na mesa');
  assert.equal(done.body.done_count, 1);
  assert.equal(done.body.points_earned, 3);

  const again = await anon()
    .put(`/missions/${board.token}/items/${first.id}/done`)
    .send({ note: 'outra' });
  const still = again.body.missions.find(m => m.id === first.id);
  assert.equal(still.done_at, ticked.done_at);
  assert.equal(still.done_note, 'Deixei na mesa');

  const undo = await anon().delete(`/missions/${board.token}/items/${first.id}/done`);
  assert.equal(undo.status, 200);
  assert.equal(undo.body.missions.find(m => m.id === first.id).done_at, null);
  assert.equal(undo.body.points_earned, 0);

  const unknown = await anon().put(`/missions/${board.token}/items/zzz/done`).send({});
  assert.equal(unknown.status, 404);
});

test('PUT .../done: concurrent ticks on different missions both stick', async () => {
  const { board } = await createBoard();
  const [a, b] = board.missions;
  await Promise.all([
    anon().put(`/missions/${board.token}/items/${a.id}/done`).send({}),
    anon().put(`/missions/${board.token}/items/${b.id}/done`).send({}),
  ]);
  const res = await anon().get(`/missions/${board.token}`);
  assert.equal(res.body.done_count, 2);
  assert.equal(res.body.points_earned, 5);
});

test('PUT /missions/:token: only the owner edits; done state survives the edit', async () => {
  const { owner_token: ownerToken, board } = await createBoard();
  const [first] = board.missions;
  await anon().put(`/missions/${board.token}/items/${first.id}/done`).send({});

  const body = {
    sender_name: 'Ana',
    recipient_name: 'Rui',
    // Tries to un-tick by sending done_at: null — must be ignored.
    missions: [
      { ...first, title: 'Traz um café grande', done_at: null },
      { title: 'Leva o lixo', icon: 'home', points: 1, done_at: '2020-01-01T00:00:00Z' },
    ],
  };

  const stranger = await anon().put(`/missions/${board.token}`).send(body);
  assert.equal(stranger.status, 403);

  const res = await anon().put(`/missions/${board.token}`).set('X-Owner-Token', ownerToken).send(body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.missions.length, 2);
  const kept = res.body.missions[0];
  assert.equal(kept.id, first.id);
  assert.equal(kept.title, 'Traz um café grande');
  assert.ok(kept.done_at, 'the edit must not undo a completed mission');
  const added = res.body.missions[1];
  assert.notEqual(added.id, undefined);
  assert.equal(added.done_at, null, 'a new mission cannot arrive already done');
  assert.equal(res.body.is_owner, true);
});

test('DELETE /missions/:token: owner only', async () => {
  const { owner_token: ownerToken, board } = await createBoard();
  const stranger = await anon().delete(`/missions/${board.token}`);
  assert.equal(stranger.status, 403);
  const res = await anon().delete(`/missions/${board.token}`).set('X-Owner-Token', ownerToken);
  assert.equal(res.status, 204);
  const gone = await anon().get(`/missions/${board.token}`);
  assert.equal(gone.status, 404);
});

test('expired boards are gone and get purged on the next create', async () => {
  const { board } = await createBoard();
  await MissionBoard.update(
    { expires_at: new Date(Date.now() - 1000) },
    { where: { token: board.token } }
  );
  const res = await anon().get(`/missions/${board.token}`);
  assert.equal(res.status, 404);
  const tick = await anon().put(`/missions/${board.token}/items/${board.missions[0].id}/done`);
  assert.equal(tick.status, 404);

  await createBoard();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await MissionBoard.count({ where: { token: board.token } }), 0);
});

test('a tick pushes the expiry forward', async () => {
  const { board } = await createBoard();
  const soon = new Date(Date.now() + 60 * 1000);
  await MissionBoard.update({ expires_at: soon }, { where: { token: board.token } });
  const res = await anon().put(`/missions/${board.token}/items/${board.missions[0].id}/done`);
  assert.ok(new Date(res.body.expires_at) > new Date(Date.now() + 29 * 24 * 60 * 60 * 1000));
});
