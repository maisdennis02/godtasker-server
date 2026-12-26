const { test } = require('node:test');
const assert = require('node:assert/strict');

const { DRAFT_SCHEMA, buildUserMessage, normalizeDraft } = require('../../src/lib/missionDraft');

const mission = over => ({ title: 'Comprar pão', note: null, icon: 'food', points: 0, place: null, ...over });

test('normalizeDraft: keeps at most 10 missions and drops blank titles', () => {
  const missions = [mission({ title: ' ' }), ...Array.from({ length: 12 }, (_, i) => mission({ title: `M${i}` }))];
  const out = normalizeDraft({ missions, notes: [] });
  assert.equal(out.missions.length, 10);
  assert.equal(out.missions[0].title, 'M0');
});

test('normalizeDraft: clips text, snaps points, defaults the icon', () => {
  const out = normalizeDraft({
    sender_name: 'x'.repeat(60),
    recipient_name: '',
    missions: [mission({ title: 't'.repeat(100), note: 'n'.repeat(400), points: 7, icon: 'dragon', place: 'p'.repeat(200) })],
    notes: ['ok', '', 'a', 'b', 'c'],
  });
  assert.equal(out.sender_name.length, 40);
  assert.equal(out.recipient_name, null);
  const m = out.missions[0];
  assert.equal(m.title.length, 80);
  assert.equal(m.note.length, 300);
  assert.equal(m.points, 5);
  assert.equal(m.icon, 'other');
  assert.equal(m.place.length, 120);
  assert.deepEqual(out.notes, ['ok', 'a', 'b']);
});

test('normalizeDraft: survives garbage', () => {
  for (const raw of [null, 'x', 42, { missions: 'no' }, { missions: [null, 3, { title: 5 }] }]) {
    const out = normalizeDraft(raw);
    assert.deepEqual(out.missions, []);
    assert.deepEqual(out.notes, []);
  }
  assert.equal(normalizeDraft({ missions: [mission({ points: -3 })] }).missions[0].points, 0);
});

test('the schema offers only the icons and points the page knows', () => {
  const item = DRAFT_SCHEMA.properties.missions.items.properties;
  assert.ok(item.icon.enum.includes('pet'));
  assert.deepEqual(item.points.enum, [0, 1, 2, 3, 5, 10]);
  assert.equal(buildUserMessage('oi'), '<message>\noi\n</message>');
});
