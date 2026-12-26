// Own process: the limiters are built once at module load from these values.
process.env.MISSION_DRAFT_RATE_LIMIT = '6';

const { test, beforeEach, after } = require('node:test');
const { assert, anon, resetDb, closeDb, stubs } = require('../support/helpers');

beforeEach(async () => {
  await resetDb();
  stubs.ai.calls.length = 0;
  stubs.ai.configured = true;
});
after(closeDb);

// Each test sends from its own client IP (trust proxy = 1), so the per-IP
// limit only bites in the test that is about it.
let ipSeq = 0;
const from = () => {
  ipSeq += 1;
  const ip = `203.0.113.${ipSeq}`;
  return text => anon().post('/missions/draft').set('X-Forwarded-For', ip).send({ text });
};

test('POST /missions/draft: no account needed; returns the cleaned draft', async () => {
  stubs.aiDraft({
    sender_name: 'Ana',
    recipient_name: 'Rui',
    missions: [
      { title: 'Comprar pão', note: '6 pães franceses', icon: 'food', points: 3, place: 'Padaria Real, Rua Augusta' },
      { title: '  Levar o Thor pra passear  ', note: null, icon: 'not-an-icon', points: 6, place: null },
      { title: '   ', note: null, icon: 'other', points: 0, place: null },
    ],
    notes: [],
  });
  const send = from();
  const res = await send('Aqui é a Ana. Rui, compra 6 pães na Padaria Real da Augusta (3 pontos) e leva o Thor pra passear');

  assert.equal(res.status, 200);
  assert.equal(res.body.sender_name, 'Ana');
  assert.equal(res.body.recipient_name, 'Rui');
  assert.equal(res.body.missions.length, 2, 'blank titles are dropped');
  assert.deepEqual(res.body.missions[0], {
    title: 'Comprar pão',
    note: '6 pães franceses',
    icon: 'food',
    points: 3,
    place: 'Padaria Real, Rua Augusta',
  });
  assert.equal(res.body.missions[1].title, 'Levar o Thor pra passear');
  assert.equal(res.body.missions[1].icon, 'other', 'unknown icon falls back');
  assert.equal(res.body.missions[1].points, 5, 'points snap to the page buttons');

  assert.equal(stubs.ai.calls.length, 1);
  const call = stubs.ai.calls[0];
  assert.equal(call.output_config.format.type, 'json_schema');
  assert.match(call.messages[0].content, /^<message>\nAqui é a Ana/);
  // Creates nothing.
  assert.equal((await anon().get('/missions/anything')).status, 404);
});

test('POST /missions/draft: validation and configuration', async () => {
  const send = from();
  assert.equal((await send('')).status, 400);
  assert.equal((await send('x'.repeat(1001))).status, 400);
  assert.equal(stubs.ai.calls.length, 0);

  stubs.ai.configured = false;
  assert.equal((await send('compra pão')).status, 503);
  assert.equal(stubs.ai.calls.length, 0);
});

test('POST /missions/draft: model failure, refusal and bad JSON map to errors', async () => {
  const send = from();
  stubs.ai.next = new Error('boom');
  assert.equal((await send('compra pão')).status, 502);

  stubs.ai.next = { stop_reason: 'refusal', content: [], usage: {} };
  assert.equal((await send('compra pão')).status, 422);

  stubs.ai.next = { stop_reason: 'end_turn', content: [{ type: 'text', text: '{oops' }], usage: {} };
  assert.equal((await send('compra pão')).status, 502);
});

test('POST /missions/draft: capped per IP', async () => {
  const send = from();
  stubs.aiDraft({ sender_name: null, recipient_name: null, missions: [], notes: [] });
  for (let i = 0; i < 6; i += 1) assert.equal((await send('compra pão')).status, 200, `call ${i + 1}`);
  const blocked = await send('compra pão');
  assert.equal(blocked.status, 429);
  assert.equal(stubs.ai.calls.length, 6, 'the blocked call never reaches the model');
  // Another IP is not affected.
  assert.equal((await from()('compra pão')).status, 200);
});
