import * as Yup from 'yup';

import aiConfig from '../../../config/ai';
import logger from '../../../lib/logger';
import { monitor } from '../../../lib/health';
import { classifyAi } from '../../../lib/serviceChecks';
import { createMessage, isConfigured } from '../../../lib/anthropic';
import {
  DRAFT_SCHEMA,
  MAX_TEXT_LENGTH,
  SYSTEM_PROMPT,
  buildCandidates,
  buildUserMessage,
  normalizeDraft,
} from '../../../lib/taskDraft';
import { isBlockedBetween } from '../../utils/blocks';
import { loadCurrentUser } from '../../utils/currentUser';

class TaskDraftController {
  // POST /tasks/draft  { text, utc_offset_minutes }
  // Fills the new-task form from one free-form message. Creates nothing: the
  // app shows the draft in the form and the user still reviews and sends it.
  // utc_offset_minutes is the device's offset from UTC (-180 in Brasília), so
  // "tomorrow 6pm" means the user's 6pm.
  async store(req, res) {
    const schema = Yup.object().shape({
      text: Yup.string().trim().required().max(MAX_TEXT_LENGTH),
      utc_offset_minutes: Yup.number().integer().min(-14 * 60).max(14 * 60).required(),
    });
    if (!(await schema.isValid(req.body))) {
      return res.status(400).json({ error: 'Validation failed' });
    }

    if (!isConfigured() || monitor.isFailing('ai')) {
      logger.warn('[task-draft] unavailable (no key, or the last check failed) — refusing');
      return res.status(503).json({ error: 'Task drafting is not configured' });
    }

    const me = await loadCurrentUser(req, res);
    if (!me) return null;

    const following = await me.getFollowing({ where: { canceled_at: null } });
    const candidates = buildCandidates(
      me,
      following.filter(u => !isBlockedBetween(me, u))
    );

    const now = new Date();
    const offsetMinutes = Number(req.body.utc_offset_minutes);

    let response;
    try {
      response = await createMessage({
        model: aiConfig.model,
        max_tokens: 4096,
        output_config: {
          effort: 'low',
          format: { type: 'json_schema', schema: DRAFT_SCHEMA },
        },
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: buildUserMessage({
              text: req.body.text.trim(),
              now,
              offsetMinutes,
              candidates,
            }),
          },
        ],
      });
    } catch (err) {
      logger.error({ err: err.message, status: err.status }, '[task-draft] model call failed');
      monitor.report('ai', classifyAi(err));
      return res.status(502).json({ error: 'Could not read the task right now' });
    }

    logger.info(
      {
        userId: me.id,
        stop: response.stop_reason,
        inputTokens: response.usage?.input_tokens,
        outputTokens: response.usage?.output_tokens,
      },
      '[task-draft] done'
    );

    if (response.stop_reason !== 'end_turn') {
      logger.warn({ stop: response.stop_reason, details: response.stop_details }, '[task-draft] no draft');
      return res.status(422).json({ error: 'Could not read the task from this message' });
    }

    const textBlock = response.content.find(b => b.type === 'text');
    let raw;
    try {
      raw = JSON.parse(textBlock?.text ?? '');
    } catch {
      logger.error('[task-draft] model returned invalid JSON');
      return res.status(502).json({ error: 'Could not read the task right now' });
    }

    return res.json(normalizeDraft(raw, { candidates, now, offsetMinutes }));
  }
}

export default new TaskDraftController();
