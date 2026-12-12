// Task location: saving a place with a task, who may change it, and the
// "be there to complete" gate on confirm.
const { test, beforeEach, after } = require('node:test');
const {
  assert,
  as,
  resetDb,
  createUser,
  createTask,
  closeDb,
  Task,
} = require('../support/helpers');

let alice; // requester
let bob; // assignee

beforeEach(async () => {
  await resetDb();
  alice = await createUser({ user_name: 'alice' });
  bob = await createUser({ user_name: 'bob' });
});
after(closeDb);

// Praça da Sé, São Paulo, and a point ~1.1 km north of it.
const se = { lat: -23.5503, lng: -46.6339 };
const north = { lat: -23.5403, lng: -46.6339 };

const place = {
  location_lat: se.lat,
  location_lng: se.lng,
  location_label: 'Praça da Sé',
  location_required: true,
};

test('POST /tasks: stores the place and returns it on the lists', async () => {
  const res = await as(alice)
    .post('/tasks')
    .send({ assignee_email: bob.email, name: 'Meet me', ...place });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.location_lat, se.lat);
  assert.equal(res.body.location_lng, se.lng);
  assert.equal(res.body.location_label, 'Praça da Sé');
  assert.equal(res.body.location_required, true);

  const received = await as(bob).get('/tasks/unfinished?nameFilter=');
  assert.equal(received.body[0].location_lat, se.lat);
  assert.equal(received.body[0].location_required, true);
  const sent = await as(alice).get('/tasks/user/unfinished?nameFilter=&assigneeNameFilter=');
  assert.equal(sent.body[0].location_label, 'Praça da Sé');
});

test('POST /tasks: a task without a place has none and is not gated', async () => {
  const res = await as(alice).post('/tasks').send({ assignee_email: bob.email, name: 'Anywhere' });
  assert.equal(res.status, 200);
  assert.equal(res.body.location_lat, null);
  assert.equal(res.body.location_lng, null);
  assert.equal(res.body.location_required, false);

  const done = await as(bob).put(`/tasks/confirm/${res.body.id}`).send({});
  assert.equal(done.status, 200);
});

test('POST /tasks: rejects a malformed place and creates nothing', async () => {
  const bad = [
    { location_lat: se.lat },
    { location_lat: 120, location_lng: 0 },
    { location_lat: 'north', location_lng: 'west' },
    { location_required: true },
  ];
  for (const fields of bad) {
    const res = await as(alice)
      .post('/tasks')
      .send({ assignee_email: bob.email, name: 'Bad place', ...fields });
    assert.equal(res.status, 400, JSON.stringify(fields));
  }
  assert.equal(await Task.count(), 0);
});

test('PUT /tasks/:id: the requester can move, relabel, relax and clear the place', async () => {
  const task = await createTask(alice, bob, place);

  // An update that doesn't mention the place leaves it alone.
  const rename = await as(alice).put(`/tasks/${task.id}`).send({ name: 'Renamed' });
  assert.equal(rename.status, 200);
  assert.equal(rename.body.location_lat, se.lat);
  assert.equal(rename.body.location_required, true);

  // One field at a time keeps the rest.
  const relax = await as(alice).put(`/tasks/${task.id}`).send({ location_required: false });
  assert.equal(relax.status, 200);
  assert.equal(relax.body.location_required, false);
  assert.equal(relax.body.location_lat, se.lat);
  assert.equal(relax.body.location_label, 'Praça da Sé');

  const moved = await as(alice)
    .put(`/tasks/${task.id}`)
    .send({ location_lat: north.lat, location_lng: north.lng, location_label: 'Up north' });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.location_lat, north.lat);
  assert.equal(moved.body.location_label, 'Up north');

  const cleared = await as(alice).put(`/tasks/${task.id}`).send({
    location_lat: null,
    location_lng: null,
    location_label: null,
    location_required: false,
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.location_lat, null);
  assert.equal(cleared.body.location_lng, null);
  assert.equal(cleared.body.location_label, null);
  assert.equal(cleared.body.location_required, false);
});

test('PUT /tasks/:id: a malformed place is rejected and nothing changes', async () => {
  const task = await createTask(alice, bob, place);
  const res = await as(alice).put(`/tasks/${task.id}`).send({ name: 'X', location_lat: 500 });
  assert.equal(res.status, 400);
  const fresh = await Task.findByPk(task.id);
  assert.equal(fresh.name, 'Test task');
  assert.equal(fresh.location_lat, se.lat);
});

test('PUT /tasks/:id: the assignee cannot change the place, but can still update the rest', async () => {
  const task = await createTask(alice, bob, place);

  const drop = await as(bob).put(`/tasks/${task.id}`).send({ location_required: false });
  assert.equal(drop.status, 403);
  const move = await as(bob)
    .put(`/tasks/${task.id}`)
    .send({ location_lat: north.lat, location_lng: north.lng });
  assert.equal(move.status, 403);

  const fresh = await Task.findByPk(task.id);
  assert.equal(fresh.location_required, true);
  assert.equal(fresh.location_lat, se.lat);

  const other = await as(bob).put(`/tasks/${task.id}`).send({ status_bar: 10 });
  assert.equal(other.status, 200);
});

test('confirm: a "be there" task needs a position', async () => {
  const task = await createTask(alice, bob, place);
  const res = await as(bob).put(`/tasks/confirm/${task.id}`).send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'location_missing');
  assert.equal((await Task.findByPk(task.id)).end_date, null);
});

test('confirm: too far is refused with the distance', async () => {
  const task = await createTask(alice, bob, place);
  const res = await as(bob)
    .put(`/tasks/confirm/${task.id}`)
    .send({ lat: north.lat, lng: north.lng, accuracy: 20 });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'location_too_far');
  assert.ok(res.body.distance > 1100 && res.body.distance < 1125, `got ${res.body.distance}`);
  assert.equal((await Task.findByPk(task.id)).end_date, null);
});

test('confirm: at the place the task ends, and the position is not stored', async () => {
  const task = await createTask(alice, bob, place);
  const res = await as(bob)
    .put(`/tasks/confirm/${task.id}`)
    .send({ lat: se.lat + 0.0003, lng: se.lng, accuracy: 15 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.end_date);
  // The task still points at its own place, not at where the assignee stood.
  assert.equal(res.body.location_lat, se.lat);
  assert.equal(res.body.lat, undefined);
});

test('confirm: a place without the requirement does not gate', async () => {
  const task = await createTask(alice, bob, { ...place, location_required: false });
  const res = await as(bob).put(`/tasks/confirm/${task.id}`).send({});
  assert.equal(res.status, 200);
  assert.ok(res.body.end_date);
});

test('confirm: the place check comes with approval too', async () => {
  const task = await createTask(alice, bob, { ...place, approval_required: true });
  const far = await as(bob)
    .put(`/tasks/confirm/${task.id}`)
    .send({ lat: north.lat, lng: north.lng });
  assert.equal(far.status, 400);
  assert.equal((await Task.findByPk(task.id)).approval_requested_at, null);

  const there = await as(bob).put(`/tasks/confirm/${task.id}`).send({ lat: se.lat, lng: se.lng });
  assert.equal(there.status, 200);
  assert.ok(there.body.approval_requested_at);
  assert.equal(there.body.end_date, null);
});
