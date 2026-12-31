import { Op } from 'sequelize';

import MissionBoard from '../models/MissionBoard';
import logger from '../../lib/logger';
import { emitLinkTaskChanged, notifyLinkTaskDone } from '../../lib/linkTaskEvents';
import {
  expiresFrom,
  hashOwnerToken,
  newBoardToken,
  newOwnerToken,
  ownerTokenMatches,
  parseBoard,
  parseDoneNote,
  serializeBoard,
} from '../utils/missions';

// Missions by link (lalatask.com/missao). Public, no account:
//   POST   /missions                              create → { owner_token, board }
//   GET    /missions/:token                       the board (anyone with the link)
//   PUT    /missions/:token                       edit (X-Owner-Token)
//   DELETE /missions/:token                       delete (X-Owner-Token)
//   PUT    /missions/:token/items/:itemId/done    recipient marks a mission done
//   DELETE /missions/:token/items/:itemId/done    …and takes it back

const notFound = res =>
  res.status(404).json({ error: 'This link does not exist or has expired.' });

function findLive(token, options = {}) {
  if (typeof token !== 'string' || token.length > 32) return null;
  return MissionBoard.findOne({
    where: { token, canceled_at: null, expires_at: { [Op.gt]: new Date() } },
    ...options,
  });
}

// Runs `fn(board, transaction)` with the board row locked, so two people
// ticking missions at the same time can't overwrite each other's JSON.
async function withLockedBoard(token, fn) {
  return MissionBoard.sequelize.transaction(async transaction => {
    const board = await findLive(token, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    return fn(board, transaction);
  });
}

// Tasks sent from an account stay in the sender's list; only the link dies.
async function purgeExpired() {
  try {
    await MissionBoard.destroy({
      where: { requester_id: null, expires_at: { [Op.lte]: new Date() } },
    });
  } catch (err) {
    logger.warn({ err }, '[missions] purge of expired boards failed');
  }
}

class MissionBoardController {
  async store(req, res) {
    const parsed = parseBoard(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const ownerToken = newOwnerToken();
    const board = await MissionBoard.create({
      ...parsed.board,
      token: newBoardToken(),
      owner_token_hash: hashOwnerToken(ownerToken),
      expires_at: expiresFrom(),
    });
    logger.info(
      { boardId: board.id, missions: parsed.board.missions.length },
      '[missions] board created'
    );
    // Housekeeping off the request path.
    purgeExpired();
    return res.status(201).json({ owner_token: ownerToken, board: serializeBoard(board) });
  }

  async show(req, res) {
    const board = await findLive(req.params.token);
    if (!board) return notFound(res);
    const isOwner = ownerTokenMatches(req.get('X-Owner-Token'), board.owner_token_hash);
    return res.json({ ...serializeBoard(board), is_owner: isOwner });
  }

  async update(req, res) {
    const result = await withLockedBoard(req.params.token, async (board, transaction) => {
      if (!board) return { status: 404 };
      if (!ownerTokenMatches(req.get('X-Owner-Token'), board.owner_token_hash)) {
        return { status: 403, body: { error: 'Only the sender can edit these missions.' } };
      }
      const parsed = parseBoard(req.body, board.missions);
      if (parsed.error) return { status: 400, body: { error: parsed.error } };
      board.set({ ...parsed.board, expires_at: expiresFrom() });
      board.changed('missions', true);
      await board.save({ transaction });
      return { status: 200, body: { ...serializeBoard(board), is_owner: true } };
    });
    if (result.status === 404) return notFound(res);
    return res.status(result.status).json(result.body);
  }

  async delete(req, res) {
    const board = await findLive(req.params.token);
    if (!board) return notFound(res);
    if (!ownerTokenMatches(req.get('X-Owner-Token'), board.owner_token_hash)) {
      return res.status(403).json({ error: 'Only the sender can delete these missions.' });
    }
    await board.destroy();
    return res.status(204).end();
  }

  // PUT marks done (idempotent: a second tap keeps the first time and note);
  // DELETE takes it back, for a mis-tap.
  async setDone(req, res) {
    const done = req.method === 'PUT';
    let changed = null;
    const result = await withLockedBoard(req.params.token, async (board, transaction) => {
      if (!board) return { status: 404 };
      const missions = Array.isArray(board.missions) ? board.missions : [];
      const index = missions.findIndex(m => m.id === req.params.itemId);
      if (index === -1) return { status: 404 };
      const current = missions[index];
      let next = current;
      if (done && !current.done_at) {
        next = {
          ...current,
          done_at: new Date().toISOString(),
          done_note: parseDoneNote(req.body && req.body.note),
        };
      } else if (!done && current.done_at) {
        next = { ...current, done_at: null, done_note: null };
      }
      if (next !== current) {
        const updated = missions.slice();
        updated[index] = next;
        board.set({ missions: updated, expires_at: expiresFrom() });
        board.changed('missions', true);
        // One push per task, however many times it is ticked and unticked.
        const notify = !!board.requester_id && done && !board.done_notified_at;
        if (notify) board.done_notified_at = new Date();
        await board.save({ transaction });
        changed = { board, notify };
      }
      const isOwner = ownerTokenMatches(req.get('X-Owner-Token'), board.owner_token_hash);
      return { status: 200, body: { ...serializeBoard(board), is_owner: isOwner } };
    });
    // After the commit, so a refetch sees the new state.
    if (changed) {
      emitLinkTaskChanged(changed.board, done ? 'completed' : 'updated');
      if (changed.notify) notifyLinkTaskDone(changed.board);
    }
    if (result.status === 404) return notFound(res);
    return res.status(result.status).json(result.body);
  }
}

export default new MissionBoardController();
