const { test, beforeEach, after } = require('node:test');
const { assert, as, anon, resetDb, createUser, closeDb, stubs, User } = require('../support/helpers');

let alice;
let bob;
let carol;

beforeEach(async () => {
  await resetDb();
  alice = await createUser({ user_name: 'alice', first_name: 'Alice' });
  bob = await createUser({ user_name: 'bob', first_name: 'Bob' });
  carol = await createUser({ user_name: 'carol', first_name: 'Carol' });
  await alice.addFollowing(bob.id);
  await alice.addFollowing(carol.id);
});
after(closeDb);

const inTwoDays = () => {
  // A local (UTC+0 here) wall-clock string two days ahead, as the model writes it.
  const d = new Date(Date.now() + 48 * 3600 * 1000);
  return d.toISOString().slice(0, 13) + ':00';
};

const draftReply = overrides => ({
  name: 'Clean the garage',
  description: null,
  assignee_id: bob.id,
  assignee_email: null,
  assignee_mention: 'Bob',
  start_date: null,
  due_date: inTwoDays(),
  subtasks: ['Take out the trash'],
  confirm_photo: true,
  approval_required: false,
  notes: [],
  ...overrides,
});

test('POST /tasks/draft: returns the draft and sends the followed users as candidates', async () => {
  stubs.aiDraft(draftReply());
  const res = await as(alice)
    .post('/tasks/draft')
    .send({ text: 'Ask Bob to clean the garage in two days, with a photo', utc_offset_minutes: 0 });

  assert.equal(res.status, 200);
  assert.equal(res.body.draft.name, 'Clean the garage');
  assert.equal(res.body.draft.assignee.email, bob.email);
  assert.equal(res.body.draft.confirm_photo, true);
  assert.deepEqual(res.body.missing, []);

  assert.equal(stubs.ai.calls.length, 1);
  const call = stubs.ai.calls[0];
  assert.equal(call.model, 'claude-haiku-5-5');
  assert.equal(call.output_config.format.type, 'json_schema');
  const prompt = call.messages[0].content;
  for (const u of [alice, bob, carol]) assert.ok(prompt.includes(u.email), `candidate ${u.user_name}`);
  assert.match(prompt, /<message>\nAsk Bob/);
  // Creates nothing.
  assert.equal(stubs.fcm.sent.length, 0);
});

test('POST /tasks/draft: blocked users are not offered as candidates', async () => {
  await User.update({ blocked_list: [carol.email] }, { where: { id: alice.id } });
  stubs.aiDraft(draftReply({ assignee_id: carol.id }));
  const res = await as(alice).post('/tasks/draft').send({ text: 'Carol: wash the car', utc_offset_minutes: 0 });

  assert.equal(res.status, 200);
  assert.ok(!stubs.ai.calls[0].messages[0].content.includes(carol.email));
  assert.equal(res.body.draft.assignee, null);
  assert.ok(res.body.missing.includes('assignee'));
});

test('POST /tasks/draft: validation, auth and configuration', async () => {
  assert.equal((await anon().post('/tasks/draft').send({ text: 'x', utc_offset_minutes: 0 })).status, 401);
  assert.equal((await as(alice).post('/tasks/draft').send({ utc_offset_minutes: 0 })).status, 400);
  assert.equal((await as(alice).post('/tasks/draft').send({ text: 'x' })).status, 400);
  assert.equal(
    (await as(alice).post('/tasks/draft').send({ text: 'x'.repeat(2001), utc_offset_minutes: 0 })).status,
    400
  );

  stubs.ai.configured = false;
  assert.equal((await as(alice).post('/tasks/draft').send({ text: 'x', utc_offset_minutes: 0 })).status, 503);
  assert.equal(stubs.ai.calls.length, 0);
});

test('POST /tasks/draft: model failure, refusal and bad JSON map to errors', async () => {
  const send = () => as(alice).post('/tasks/draft').send({ text: 'something', utc_offset_minutes: 0 });

  stubs.ai.next = new Error('boom');
  assert.equal((await send()).status, 502);

  stubs.ai.next = { stop_reason: 'refusal', content: [], usage: {} };
  assert.equal((await send()).status, 422);

  stubs.ai.next = { stop_reason: 'end_turn', content: [{ type: 'text', text: '{oops' }], usage: {} };
  assert.equal((await send()).status, 502);
});
