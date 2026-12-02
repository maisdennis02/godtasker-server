const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildCandidates,
  buildUserMessage,
  fromLocal,
  localNow,
  normalizeDraft,
} = require('../../src/lib/taskDraft');

const BRT = -180; // Brasília, UTC-3
// Wednesday 2 December 2026, 14:30 in Brasília.
const now = new Date('2026-12-02T17:30:00.000Z');

const candidates = buildCandidates(
  { id: 1, email: 'me@x.com', user_name: 'me', first_name: 'Den' },
  [
    { id: 2, email: 'ana@x.com', user_name: 'aninha', first_name: 'Ana', last_name: 'Lima' },
    { id: 1, email: 'me@x.com', user_name: 'me' },
  ]
);

const base = {
  name: 'Limpar a garagem',
  description: null,
  assignee_id: null,
  assignee_email: null,
  assignee_mention: null,
  start_date: null,
  due_date: null,
  subtasks: [],
  confirm_photo: false,
  approval_required: false,
  notes: [],
};
const normalize = raw => normalizeDraft({ ...base, ...raw }, { candidates, now, offsetMinutes: BRT });

test('buildCandidates: the user first and marked, no duplicates', () => {
  assert.deepEqual(
    candidates.map(c => [c.id, c.name, !!c.is_the_user]),
    [
      [1, 'Den', true],
      [2, 'Ana Lima', false],
    ]
  );
});

test('localNow / buildUserMessage: wall clock at the user offset, message fenced', () => {
  assert.deepEqual(localNow(now, BRT), { iso: '2026-12-02T14:30', weekday: 'Wednesday' });
  const msg = buildUserMessage({ text: 'oi', now, offsetMinutes: BRT, candidates });
  assert.match(msg, /2026-12-02T14:30 \(Wednesday\)/);
  assert.match(msg, /<message>\noi\n<\/message>$/);
});

test('fromLocal: local wall clock -> UTC instant; rejects junk', () => {
  assert.equal(fromLocal('2026-12-04T18:00', BRT).toISOString(), '2026-12-04T21:00:00.000Z');
  assert.equal(fromLocal('2026-02-31T18:00', BRT), null);
  assert.equal(fromLocal('2026-12-04 18:00', BRT), null);
  assert.equal(fromLocal('2026-12-04T25:00', BRT), null);
  assert.equal(fromLocal(null, BRT), null);
});

test('normalizeDraft: a candidate id becomes that person; dates become UTC ISO', () => {
  const { draft, missing, notes } = normalize({
    assignee_id: 2,
    due_date: '2026-12-04T18:00',
    subtasks: [' tirar o lixo ', '', 'varrer'],
    confirm_photo: true,
    notes: ['ok'],
  });
  assert.deepEqual(draft.assignee, { email: 'ana@x.com', name: 'Ana Lima', user_name: 'aninha' });
  assert.equal(draft.due_date, '2026-12-04T21:00:00.000Z');
  assert.deepEqual(draft.subtasks, ['tirar o lixo', 'varrer']);
  assert.equal(draft.confirm_photo, true);
  assert.equal(draft.approval_required, false);
  assert.deepEqual(missing, []);
  assert.deepEqual(notes, ['ok']);
});

test('normalizeDraft: an id outside the candidates is dropped', () => {
  const { draft, missing } = normalize({ assignee_id: 99 });
  assert.equal(draft.assignee, null);
  assert.deepEqual(missing, ['assignee', 'due_date']);
});

test('normalizeDraft: a typed email is kept, and matched to a candidate when it is one', () => {
  assert.deepEqual(normalize({ assignee_email: 'new@y.com' }).draft.assignee, {
    email: 'new@y.com',
    name: null,
    user_name: null,
  });
  assert.equal(normalize({ assignee_email: 'ANA@x.com' }).draft.assignee.email, 'ana@x.com');
  assert.equal(normalize({ assignee_email: 'not an email' }).draft.assignee, null);
});

test('normalizeDraft: past dates and a due date before the start are dropped', () => {
  const past = normalize({ assignee_id: 2, start_date: '2026-12-01T09:00', due_date: '2026-12-01T18:00' });
  assert.equal(past.draft.start_date, null);
  assert.equal(past.draft.due_date, null);
  assert.deepEqual(past.missing, ['due_date']);

  const inverted = normalize({ assignee_id: 2, start_date: '2026-12-05T09:00', due_date: '2026-12-04T18:00' });
  assert.equal(inverted.draft.start_date, '2026-12-05T12:00:00.000Z');
  assert.equal(inverted.draft.due_date, null);
});

test('normalizeDraft: no title -> name is missing; garbage input does not throw', () => {
  assert.deepEqual(normalize({ name: '  ', assignee_id: 1, due_date: '2026-12-03T18:00' }).missing, ['name']);
  const junk = normalizeDraft('nonsense', { candidates, now, offsetMinutes: BRT });
  assert.deepEqual(junk.missing, ['name', 'assignee', 'due_date']);
  assert.deepEqual(junk.draft.subtasks, []);
});
