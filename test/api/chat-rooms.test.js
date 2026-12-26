const { test, beforeEach, after } = require('node:test');
const { EventEmitter } = require('node:events');
const { assert, resetDb, createUser, tokenFor, closeDb } = require('../support/helpers');
const Message = require('../../src/app/models/Message').default;
const { registerSocket } = require('../../src/lib/chatRooms');

let alice;
let bob;
let carol;

// Stands in for a socket.io connection: records the rooms it is in.
function connect(token) {
  const socket = new EventEmitter();
  socket.id = 'test';
  socket.handshake = { auth: token ? { token } : {} };
  socket.rooms = new Set();
  socket.join = room => socket.rooms.add(room);
  socket.leave = room => socket.rooms.delete(room);
  registerSocket(socket);
  // Runs a listener and waits for it, async ones included.
  socket.fire = (event, arg) => Promise.all(socket.listeners(event).map(fn => fn(arg)));
  return socket;
}

beforeEach(async () => {
  await resetDb();
  alice = await createUser();
  bob = await createUser();
  carol = await createUser();
  await Message.create({ chat_id: 1, user_email: alice.email, worker_email: bob.email });
});
after(closeDb);

test('chat:join: both sides of the conversation get in', async () => {
  for (const user of [alice, bob]) {
    const socket = connect(tokenFor(user));
    await socket.fire('chat:join', 1);
    assert.deepEqual([...socket.rooms], [`user_${user.id}`, 'chat_1']);
  }
});

test('chat:join: refused without a login, with a bad token, or to an outsider', async () => {
  const outsiders = [connect(), connect('not-a-jwt'), connect(tokenFor(carol))];
  for (const socket of outsiders) {
    await socket.fire('chat:join', 1);
    assert.equal(socket.rooms.has('chat_1'), false);
  }
});

test('chat:join: junk or unknown ids are refused, not fatal', async () => {
  const socket = connect(tokenFor(alice));
  for (const id of [999, null, undefined, 'abc', {}, -1, 1e30]) {
    await socket.fire('chat:join', id);
  }
  assert.deepEqual([...socket.rooms], [`user_${alice.id}`]);
});

test('chat:leave during the access check wins', async () => {
  const socket = connect(tokenFor(alice));
  const joining = socket.fire('chat:join', 1);
  await socket.fire('chat:leave', 1);
  await joining;
  assert.equal(socket.rooms.has('chat_1'), false);
});
