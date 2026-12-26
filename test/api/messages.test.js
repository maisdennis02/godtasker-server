const { test, beforeEach, after } = require('node:test');
const {
  assert,
  as,
  resetDb,
  createUser,
  closeDb,
  stubs,
  flush,
} = require('../support/helpers');
const Message = require('../../src/app/models/Message').default;
const ChatMessage = require('../../src/app/models/ChatMessage').default;

let alice;
let bob;

beforeEach(async () => {
  await resetDb();
  alice = await createUser({ user_name: 'alice', locale: 'en' });
  bob = await createUser({ user_name: 'bob', locale: 'pt-BR', notification_token: 'bob-token' });
});
after(closeDb);

const start = (me, a, b) => as(me).post('/messages/start').send({ user_email: a, worker_email: b });

test('start: creates one conversation per pair, idempotent in either direction', async () => {
  const first = await start(alice, alice.email, bob.email);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(typeof first.body.chat_id, 'number');

  const same = await start(alice, alice.email, bob.email);
  const reversed = await start(bob, bob.email, alice.email);
  assert.equal(same.body.chat_id, first.body.chat_id);
  assert.equal(reversed.body.chat_id, first.body.chat_id);
  assert.equal(await Message.count(), 1);

  // A different pair gets the next chat id.
  const carol = await createUser({ user_name: 'carol' });
  const other = await start(alice, alice.email, carol.email);
  assert.equal(other.body.chat_id, first.body.chat_id + 1);
});

test('start: both parties must exist; missing fields are 400', async () => {
  const ghost = await start(alice, alice.email, 'ghost@test.local');
  assert.equal(ghost.status, 404);
  assert.match(ghost.body.error, /ghost@test.local/);
  assert.equal(await Message.count(), 0);
  const missing = await as(alice).post('/messages/start').send({ user_email: alice.email });
  assert.equal(missing.status, 400);
});

test('start + send: blocked in either direction is 403 and nothing is persisted', async () => {
  const chat = await start(alice, alice.email, bob.email);
  await bob.update({ blocked_list: [alice.email] });

  assert.equal((await start(alice, alice.email, bob.email)).status, 403);
  assert.equal((await start(bob, bob.email, alice.email)).status, 403);

  const send = await as(alice)
    .post(`/messages/${chat.body.chat_id}/send`)
    .send({ sender_email: alice.email, recipient_email: bob.email, body: 'hi' });
  assert.equal(send.status, 403);
  assert.equal(await ChatMessage.count(), 0);
  await flush();
  assert.equal(stubs.fcm.sent.length, 0);
});

test('send: persists, bumps the header, pushes the recipient with the sender name', async () => {
  const chat = await start(alice, alice.email, bob.email);
  const chatId = chat.body.chat_id;
  const before = (await Message.findOne({ where: { chat_id: chatId } })).messaged_at;
  await new Promise(r => setTimeout(r, 5));

  const res = await as(alice)
    .post(`/messages/${chatId}/send`)
    .send({ sender_email: alice.email, recipient_email: bob.email, body: 'Oi Bob' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.chat_id, chatId);
  assert.equal(res.body.body, 'Oi Bob');

  const header = await Message.findOne({ where: { chat_id: chatId } });
  assert.ok(Number(header.messaged_at) > Number(before));

  await flush();
  assert.equal(stubs.fcm.sent.length, 1);
  assert.equal(stubs.fcm.sent[0].token, 'bob-token');
  assert.equal(stubs.fcm.sent[0].notification.title, 'alice');
  assert.equal(stubs.fcm.sent[0].notification.body, 'Oi Bob');

  const empty = await as(alice).post(`/messages/${chatId}/send`).send({ sender_email: alice.email });
  assert.equal(empty.status, 400);
});

test('outsiders cannot open, read, post into, list or delete someone else\'s conversation', async () => {
  const carol = await createUser({ user_name: 'carol' });
  const chat = await start(alice, alice.email, bob.email);
  const chatId = chat.body.chat_id;
  await as(alice).post(`/messages/${chatId}/send`).send({ sender_email: alice.email, body: 'private' });

  assert.equal((await start(carol, alice.email, bob.email)).status, 403);
  assert.equal((await as(carol).get(`/messages/${chatId}/thread`)).status, 403);
  const spoof = await as(carol)
    .post(`/messages/${chatId}/send`)
    .send({ sender_email: alice.email, recipient_email: bob.email, body: 'spoof' });
  assert.equal(spoof.status, 403);
  // A party can't speak as the other side either.
  const impersonate = await as(bob).post(`/messages/${chatId}/send`).send({ sender_email: alice.email, body: 'spoof' });
  assert.equal(impersonate.status, 403);
  assert.equal(await ChatMessage.count(), 1);

  const list = await as(carol).get(`/messages?user_email=${alice.email}`);
  assert.equal(list.status, 200);
  assert.equal(list.body.length, 0);
  const lookup = await as(carol).get(`/messages/user?user_email=${alice.email}&worker_email=${bob.email}`);
  assert.equal(lookup.status, 403);

  const header = await Message.findOne({ where: { chat_id: chatId } });
  assert.equal((await as(carol).delete(`/messages/${header.id}`)).status, 403);
  assert.equal((await as(carol).put(`/messages/${chatId}`).send({ messageObject: { message: 'x' } })).status, 403);
  assert.equal(await Message.count(), 1);
  assert.equal((await as(alice).get(`/messages/${chatId + 99}/thread`)).status, 404);
});

test('send: the recipient comes from the conversation and only their own sockets get chat:notify', async () => {
  const { io } = require('../../src/http');
  const carol = await createUser({ user_name: 'carol', notification_token: 'carol-token' });
  const chat = await start(alice, alice.email, bob.email);

  const emitted = [];
  io.to = room => ({ emit: (event, payload) => emitted.push({ room, event, payload }) });
  io.emit = (event, payload) => emitted.push({ room: '*', event, payload });
  let res;
  try {
    res = await as(alice)
      .post(`/messages/${chat.body.chat_id}/send`)
      .send({ recipient_email: carol.email, body: 'hi' });
  } finally {
    delete io.to;
    delete io.emit;
  }
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.sender_email, alice.email);
  assert.equal(res.body.recipient_email, bob.email);
  assert.ok(emitted.some(e => e.room === `user_${bob.id}` && e.event === `chat:notify_${bob.email}`));
  assert.ok(!emitted.some(e => e.room === '*'));
  await flush();
  assert.deepEqual(stubs.fcm.sent.map(m => m.token), ['bob-token']);
});

test('thread: ordered oldest first', async () => {
  const chat = await start(alice, alice.email, bob.email);
  const chatId = chat.body.chat_id;
  for (const body of ['one', 'two', 'three']) {
    await as(alice)
      .post(`/messages/${chatId}/send`)
      .send({ sender_email: alice.email, recipient_email: bob.email, body });
  }
  const res = await as(bob).get(`/messages/${chatId}/thread`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map(m => m.body), ['one', 'two', 'three']);
});

test('conversation list: includes both parties, hides blocked users', async () => {
  const carol = await createUser({ user_name: 'carol' });
  await start(alice, alice.email, bob.email);
  await start(carol, carol.email, alice.email);

  const list = await as(alice).get(`/messages?user_email=${alice.email}`);
  assert.equal(list.status, 200);
  assert.equal(list.body.length, 2);

  await alice.update({ blocked_list: [carol.email] });
  const filtered = await as(alice).get(`/messages?user_email=${alice.email}`);
  assert.equal(filtered.body.length, 1);
  assert.equal(filtered.body[0].worker_email, bob.email);
});

test('conversation list: newest message and unread count; read clears only my side', async () => {
  const chat = await start(alice, alice.email, bob.email);
  const chatId = chat.body.chat_id;
  const send = (me, body) => as(me).post(`/messages/${chatId}/send`).send({ body });

  // An opened conversation with no messages yet: nothing to preview.
  let list = await as(bob).get('/messages');
  assert.equal(list.body[0].last_message, null);
  assert.equal(list.body[0].unread_count, 0);

  await send(alice, 'one');
  await send(alice, 'two');
  await send(bob, 'reply');
  await send(alice, 'three');

  list = await as(bob).get('/messages');
  assert.equal(list.status, 200);
  assert.equal(list.body[0].last_message.body, 'three');
  assert.equal(list.body[0].last_message.sender_email, alice.email);
  assert.equal(list.body[0].last_message.is_voice, false);
  assert.equal(list.body[0].unread_count, 3);
  // Alice's own messages never count as unread for her; Bob's reply does.
  const aliceList = await as(alice).get('/messages');
  assert.equal(aliceList.body[0].unread_count, 1);

  const read = await as(bob).post(`/messages/${chatId}/read`);
  assert.equal(read.status, 200);
  assert.equal(read.body.updated, 3);
  list = await as(bob).get('/messages');
  assert.equal(list.body[0].unread_count, 0);
  assert.equal((await as(alice).get('/messages')).body[0].unread_count, 1);

  // Outsiders cannot mark someone else's conversation read.
  const carol = await createUser({ user_name: 'carol' });
  assert.equal((await as(carol).post(`/messages/${chatId}/read`)).status, 403);
  assert.equal((await as(alice).post('/messages/999999/read')).status, 404);
});

test('delete conversation: removes the header and its thread so a reused chat_id starts clean', async () => {
  const chat = await start(alice, alice.email, bob.email);
  const chatId = chat.body.chat_id;
  await as(alice).post(`/messages/${chatId}/send`).send({ sender_email: alice.email, body: 'x' });

  const header = await Message.findOne({ where: { chat_id: chatId } });
  const res = await as(alice).delete(`/messages/${header.id}`);
  assert.equal(res.status, 200);
  assert.equal(await Message.count(), 0);
  assert.equal(await ChatMessage.count({ where: { chat_id: chatId } }), 0);
  assert.equal((await as(alice).delete(`/messages/${header.id}`)).status, 404);

  // The next conversation reuses the id and has an empty thread.
  const again = await start(alice, alice.email, bob.email);
  assert.equal(again.body.chat_id, chatId);
  const thread = await as(alice).get(`/messages/${chatId}/thread`);
  assert.equal(thread.body.length, 0);
});

test('start: a conversation with yourself is 400 and legacy self-chats stay out of the list', async () => {
  const self = await start(alice, alice.email, alice.email);
  assert.equal(self.status, 400);
  assert.equal(await Message.count(), 0);

  // Rows created before the guard existed must not show up either.
  await Message.create({ chat_id: 50, user_email: alice.email, worker_email: alice.email, messaged_at: '1' });
  await start(alice, alice.email, bob.email);
  const list = await as(alice).get('/messages');
  assert.equal(list.status, 200);
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].worker_email, bob.email);
});

test('send: a voice note links the uploaded file, comes back with it in the thread, pushes a localized label', async () => {
  const File = require('../../src/app/models/File').default;
  const audio = await File.create({ name: 'voice-1.m4a', path: 'https://bucket.s3/voice-1.m4a' });
  const chat = await start(alice, alice.email, bob.email);
  const chatId = chat.body.chat_id;

  const res = await as(alice)
    .post(`/messages/${chatId}/send`)
    .send({ sender_email: alice.email, file_id: audio.id, duration_ms: 4200 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.body, null);
  assert.equal(res.body.file_id, audio.id);
  assert.equal(res.body.duration_ms, 4200);
  assert.match(res.body.audio.url, /voice-1\.m4a$/);

  const thread = await as(bob).get(`/messages/${chatId}/thread`);
  assert.equal(thread.body.length, 1);
  assert.match(thread.body[0].audio.url, /voice-1\.m4a$/);

  await flush();
  assert.equal(stubs.fcm.sent.length, 1);
  assert.equal(stubs.fcm.sent[0].notification.body, '🎤 Mensagem de voz'); // bob is pt-BR

  // Text messages carry no audio.
  const text = await as(alice).post(`/messages/${chatId}/send`).send({ body: 'oi' });
  assert.equal(text.body.audio, null);
});

test('send: unknown file or bogus duration is 400 and nothing is persisted', async () => {
  const File = require('../../src/app/models/File').default;
  const audio = await File.create({ name: 'voice-2.m4a', path: 'https://bucket.s3/voice-2.m4a' });
  const chatId = (await start(alice, alice.email, bob.email)).body.chat_id;
  const send = payload => as(alice).post(`/messages/${chatId}/send`).send(payload);

  assert.equal((await send({ file_id: audio.id + 99 })).status, 400);
  assert.equal((await send({ file_id: audio.id, duration_ms: -1 })).status, 400);
  assert.equal((await send({ file_id: audio.id, duration_ms: 'long' })).status, 400);
  assert.equal((await send({ file_id: audio.id, duration_ms: 60 * 60 * 1000 })).status, 400);
  assert.equal(await ChatMessage.count(), 0);
});

test('audio upload: non-audio files are rejected before anything reaches S3', async () => {
  const res = await as(alice)
    .post('/files/audio')
    .attach('audioFile', Buffer.from('not audio'), { filename: 'notes.txt', contentType: 'text/plain' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /audio/i);
});
