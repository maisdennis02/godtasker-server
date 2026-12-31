import { io } from '../http';
import User from '../app/models/User';
import logger from './logger';
import { sendPush } from './push';
import pushText from './pushText';

// Tells the sender's open apps to refetch. Same event as ordinary tasks; there
// is no task id because a task sent by link is a mission board.
export function emitLinkTaskChanged(board, action) {
  if (!board.requester_id) return;
  try {
    io.to(`user_${board.requester_id}`).emit('task:changed', { id: null, action });
  } catch (err) {
    logger.warn({ err, boardId: board.id }, 'task:changed emit failed');
  }
}

// "Bia concluiu: Comprar pão". Never throws: the recipient's tap already counted.
export async function notifyLinkTaskDone(board) {
  try {
    const requester = await User.findByPk(board.requester_id);
    if (!requester || !requester.notification_token) return;
    const name = board.missions[0].title;
    const title = pushText(requester, 'taskCompleted');
    const body = pushText(requester, 'linkTaskDone', { who: board.recipient_name, name });
    await sendPush({
      notification: { title, body },
      data: { channelId: 'godtaskerChannel01', title, message: body },
      android: { notification: { sound: 'default' } },
      apns: { payload: { aps: { sound: 'default' } } },
      token: requester.notification_token,
    });
  } catch (err) {
    logger.warn({ err: err.message, boardId: board.id }, '[link-tasks] done push failed');
  }
}
