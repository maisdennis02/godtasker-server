import { Op, literal, where as sqlWhere } from 'sequelize';

import MissionBoard from '../models/MissionBoard';
import User from '../models/User';
import logger from '../../lib/logger';
import { emitLinkTaskChanged } from '../../lib/linkTaskEvents';
import {
  expiresFrom,
  hashOwnerToken,
  newBoardToken,
  newOwnerToken,
  parseBoard,
} from '../utils/missions';

// Tasks sent by link from a signed-in account. Each one is a mission board
// with a single mission and a requester, opened by the recipient at
// lalatask.com/m/<token> with no account.
//   POST /link-tasks                { title, recipient_name }
//   GET  /link-tasks?scope=open|done|canceled   or ?q=text (every scope)
//   PUT  /link-tasks/:id/renew      reopen the 30-day window to resend the link
//   PUT  /link-tasks/:id/cancel     the link stops working
const DONE_AT = `"MissionBoard"."missions"->0->>'done_at'`;
const TITLE = `"MissionBoard"."missions"->0->>'title'`;
const MAX_ROWS = 50;

const SCOPES = {
  open: { canceled_at: null, [Op.and]: literal(`${DONE_AT} IS NULL`) },
  done: { canceled_at: null, [Op.and]: literal(`${DONE_AT} IS NOT NULL`) },
  canceled: { canceled_at: { [Op.ne]: null } },
};

const likeEscape = s => s.replace(/[\\%_]/g, c => `\\${c}`);

function serialize(board) {
  const mission = board.missions[0];
  return {
    id: board.id,
    token: board.token,
    title: mission.title,
    sender_name: board.sender_name,
    recipient_name: board.recipient_name,
    done_at: mission.done_at,
    done_note: mission.done_note,
    canceled_at: board.canceled_at ?? null,
    expires_at: board.expires_at,
    created_at: board.createdAt,
  };
}

class LinkTaskController {
  async store(req, res) {
    const user = await User.findByPk(req.userId);
    if (!user) return res.status(401).json({ error: 'User not found' });

    const { title, recipient_name } = req.body || {};
    const parsed = parseBoard({
      sender_name: user.first_name || user.user_name || 'LalaTask',
      recipient_name,
      missions: [{ title }],
    });
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    if (!parsed.board.recipient_name) {
      return res.status(400).json({ error: 'Tell us who this task is for.' });
    }

    const board = await MissionBoard.create({
      ...parsed.board,
      requester_id: user.id,
      token: newBoardToken(),
      // The account is the owner: nobody ever holds this key.
      owner_token_hash: hashOwnerToken(newOwnerToken()),
      expires_at: expiresFrom(),
    });
    logger.info({ boardId: board.id, userId: user.id }, '[link-tasks] created');
    emitLinkTaskChanged(board, 'created');
    return res.status(201).json(serialize(board));
  }

  async index(req, res) {
    const { scope = 'open', q } = req.query;
    const where = { requester_id: req.userId };
    const term = typeof q === 'string' ? q.trim() : '';
    if (term) {
      const like = { [Op.iLike]: `%${likeEscape(term)}%` };
      where[Op.or] = [{ recipient_name: like }, sqlWhere(literal(TITLE), like)];
    } else if (Object.hasOwn(SCOPES, scope)) {
      Object.assign(where, SCOPES[scope]);
    } else {
      return res.status(400).json({ error: 'scope must be "open", "done" or "canceled"' });
    }
    const boards = await MissionBoard.findAll({
      where,
      order: [
        scope === 'done' && !term ? [literal(DONE_AT), 'DESC'] : ['id', 'DESC'],
      ],
      limit: MAX_ROWS,
    });
    return res.json(boards.map(serialize));
  }

  // Changes an open task of mine, with the row locked against the recipient's tap.
  async change(req, res, changes, action) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id > 2147483647) {
      return res.status(404).json({ error: 'Task not found' });
    }
    const result = await MissionBoard.sequelize.transaction(async transaction => {
      const board = await MissionBoard.findOne({
        where: { id, requester_id: req.userId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!board) return { status: 404, error: 'Task not found' };
      if (board.canceled_at) return { status: 400, error: 'Task is canceled.' };
      if (board.missions[0].done_at) return { status: 400, error: 'Task is already done.' };
      await board.update(changes, { transaction });
      return { board };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    emitLinkTaskChanged(result.board, action);
    return res.json(serialize(result.board));
  }

  renew = (req, res) => this.change(req, res, { expires_at: expiresFrom() }, 'updated');

  cancel = (req, res) => this.change(req, res, { canceled_at: new Date() }, 'canceled');
}

export default new LinkTaskController();
