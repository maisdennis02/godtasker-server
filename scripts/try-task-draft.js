// Runs the AI task-draft prompt (POST /tasks/draft) over sample messages
// against the real Claude API, with made-up candidates and no database, so the
// prompt can be checked before or after changing it. Each run costs a little
// (Claude Haiku 5.5: a fraction of a cent per message).
//
//   ANTHROPIC_API_KEY=... node scripts/try-task-draft.js
//   ANTHROPIC_API_KEY=... node scripts/try-task-draft.js "Pede pro Bruno lavar o carro amanhã"
require('dotenv').config();
require('sucrase/register');

const aiConfig = require('../src/config/ai').default;
const { createMessage, isConfigured } = require('../src/lib/anthropic');
const {
  DRAFT_SCHEMA,
  SYSTEM_PROMPT,
  buildCandidates,
  buildUserMessage,
  normalizeDraft,
} = require('../src/lib/taskDraft');

const SAMPLES = [
  'Pede pra Ana limpar a garagem até sexta às 18h, com foto. Subtarefas: tirar o lixo e varrer.',
  'Lembrar de pagar a conta de luz amanhã',
  'Carlos precisa entregar o relatório semana que vem, quero aprovar antes',
  'Bruno, comprar pão',
  'Ask Ana to book the dentist for next Monday at 10am',
  'organizar a festa',
];

const me = { id: 1, email: 'den@example.com', user_name: 'den', first_name: 'Dennis' };
const following = [
  { id: 2, email: 'ana@example.com', user_name: 'aninha', first_name: 'Ana', last_name: 'Souza' },
  { id: 3, email: 'bruno@example.com', user_name: 'brunao', first_name: 'Bruno', last_name: 'Lima' },
  { id: 4, email: 'bruna@example.com', user_name: 'bruna', first_name: 'Bruna' },
];

async function main() {
  if (!isConfigured()) {
    console.error('Set ANTHROPIC_API_KEY first.');
    process.exit(1);
  }
  const texts = process.argv.slice(2).length ? process.argv.slice(2) : SAMPLES;
  const candidates = buildCandidates(me, following);
  const offsetMinutes = -180; // Brasília
  let inputTokens = 0;
  let outputTokens = 0;

  for (const text of texts) {
    const now = new Date();
    const started = Date.now();
    const response = await createMessage({
      model: aiConfig.model,
      max_tokens: 4096,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildUserMessage({ text, now, offsetMinutes, candidates }) }],
    });
    inputTokens += response.usage.input_tokens;
    outputTokens += response.usage.output_tokens;
    console.log(`\n> ${text}  (${Date.now() - started} ms, stop: ${response.stop_reason})`);
    const block = response.content.find(b => b.type === 'text');
    if (!block) continue;
    const result = normalizeDraft(JSON.parse(block.text), { candidates, now, offsetMinutes });
    console.log(JSON.stringify(result, null, 2));
  }

  console.log(`\nTokens: ${inputTokens} in, ${outputTokens} out (${texts.length} messages)`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
