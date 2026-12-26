import jwt from 'jsonwebtoken';

import authConfig from '../config/auth';
import Message from '../app/models/Message';
import User from '../app/models/User';
import { isChatParty } from '../app/utils/chatAccess';
import logger from './logger';

// Whether the signed-in user is one of the two sides of the conversation.
// Same rule as the REST thread (ChatMessageController.loadChatFor).
async function canJoinChat(userId, chatId) {
  const id = Number(chatId);
  if (!userId || !Number.isSafeInteger(id) || id <= 0) return false;
  const user = await User.findByPk(userId);
  if (!user || user.canceled_at) return false;
  const header = await Message.findOne({ where: { chat_id: id } });
  return isChatParty(header, user.email);
}

// Wires one socket connection. Rooms are the only thing deciding who hears
// what, so every join is checked against the JWT sent in the handshake; a
// socket without a valid one stays connected but hears nothing.
export function registerSocket(socket) {
  logger.debug({ socketId: socket.id }, 'socket connected');

  // Per-user room for real-time task sync (lib/taskEvents.js).
  let userId = null;
  const token = socket.handshake.auth?.token;
  if (token) {
    try {
      userId = jwt.verify(token, authConfig.secret, {
        algorithms: [authConfig.algorithm],
      }).id;
      socket.join(`user_${userId}`);
    } catch {
      logger.debug({ socketId: socket.id }, 'socket token rejected: no rooms');
    }
  }

  // Conversations open right now. The access check is async, so a screen may
  // already have closed by the time it answers.
  const open = new Set();

  socket.on('chat:join', async chatId => {
    const room = `chat_${chatId}`;
    open.add(room);
    try {
      if (!(await canJoinChat(userId, chatId))) {
        open.delete(room);
        logger.warn({ socketId: socket.id, userId }, 'chat:join refused');
        return;
      }
      if (open.has(room)) socket.join(room);
    } catch (err) {
      open.delete(room);
      logger.error({ err, userId }, 'chat:join failed');
    }
  });

  socket.on('chat:leave', chatId => {
    const room = `chat_${chatId}`;
    open.delete(room);
    socket.leave(room);
  });

  socket.on('disconnect', () => {
    open.clear();
    logger.debug({ socketId: socket.id }, 'socket disconnected');
  });
}
