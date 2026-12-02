// AI task drafting (POST /tasks/draft). Blank ANTHROPIC_API_KEY = the route
// answers 503 and the rest of the API is unaffected.
export default {
  apiKey: process.env.ANTHROPIC_API_KEY || '',
  model: process.env.AI_TASK_DRAFT_MODEL || 'claude-haiku-5-5',
};
