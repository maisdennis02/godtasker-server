import Anthropic from '@anthropic-ai/sdk';

import aiConfig from '../config/ai';

// One shared client, built on first use. The test suite replaces this module
// (test/support/stubs.js) so no request ever leaves the machine.
let client = null;

export function isConfigured() {
  return !!aiConfig.apiKey;
}

function getClient() {
  if (!client) {
    client = new Anthropic({ apiKey: aiConfig.apiKey, timeout: 30 * 1000, maxRetries: 1 });
  }
  return client;
}

export async function createMessage(params) {
  return getClient().messages.create(params);
}

// Free call that proves the key and the configured model still work.
export async function countTokens() {
  return getClient().messages.countTokens({
    model: aiConfig.model,
    messages: [{ role: 'user', content: 'ping' }],
  });
}
