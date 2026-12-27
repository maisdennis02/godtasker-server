import * as Yup from 'yup';

import aiConfig from '../../config/ai';
import logger from '../../lib/logger';
import { monitor } from '../../lib/health';
import { classifyAi } from '../../lib/serviceChecks';
import { createMessage, isConfigured } from '../../lib/anthropic';
import {
  DRAFT_SCHEMA,
  MAX_TEXT_LENGTH,
  SYSTEM_PROMPT,
  buildUserMessage,
  normalizeDraft,
} from '../../lib/missionDraft';

class MissionDraftController {
  // POST /missions/draft  { text }
  // Public (no account), like the rest of missions by link: fills the
  // create-missions form from one message. Creates nothing; the page shows the
  // draft in the form and the user reviews it before getting the link. Each
  // call is a paid model call, so the route is capped per IP and per day.
  async store(req, res) {
    const schema = Yup.object().shape({
      text: Yup.string().trim().required().max(MAX_TEXT_LENGTH),
    });
    if (!(await schema.isValid(req.body))) {
      return res.status(400).json({ error: 'Validation failed' });
    }

    if (!isConfigured() || monitor.isFailing('ai')) {
      logger.warn('[mission-draft] unavailable (no key, or the last check failed) — refusing');
      return res.status(503).json({ error: 'Mission drafting is not configured' });
    }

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
        messages: [{ role: 'user', content: buildUserMessage(req.body.text.trim()) }],
      });
    } catch (err) {
      logger.error({ err: err.message, status: err.status }, '[mission-draft] model call failed');
      monitor.report('ai', classifyAi(err));
      return res.status(502).json({ error: 'Could not read the missions right now' });
    }

    logger.info(
      {
        stop: response.stop_reason,
        inputTokens: response.usage?.input_tokens,
        outputTokens: response.usage?.output_tokens,
      },
      '[mission-draft] done'
    );

    if (response.stop_reason !== 'end_turn') {
      logger.warn({ stop: response.stop_reason, details: response.stop_details }, '[mission-draft] no draft');
      return res.status(422).json({ error: 'Could not read missions from this message' });
    }

    const textBlock = response.content.find(b => b.type === 'text');
    let raw;
    try {
      raw = JSON.parse(textBlock?.text ?? '');
    } catch {
      logger.error('[mission-draft] model returned invalid JSON');
      return res.status(502).json({ error: 'Could not read the missions right now' });
    }

    return res.json(normalizeDraft(raw));
  }
}

export default new MissionDraftController();
