import test from 'node:test';
import assert from 'node:assert/strict';
import { isChatCompletionModel, normalizeAndFilterModels } from '../shared/modelFilter';
import { MAX_MESSAGE_LENGTH, validateChatRequest, validateSettingsPayload } from '../shared/validation';
import { setupInitialPassword, verifyPassword, verifySessionToken } from './auth';

test('isChatCompletionModel excludes classifier, guard, embedding, tts, whisper, and moderation models', () => {
  assert.equal(isChatCompletionModel('groq', 'llama-3.3-70b-versatile'), true);
  assert.equal(isChatCompletionModel('groq', 'meta-llama/llama-guard-4-12b'), false);
  assert.equal(isChatCompletionModel('groq', 'meta-llama/llama-prompt-guard-2-86m'), false);
  assert.equal(isChatCompletionModel('groq', 'whisper-large-v3'), false);
  assert.equal(isChatCompletionModel('groq', 'playai-tts'), false);

  assert.equal(isChatCompletionModel('openai', 'gpt-4.1-mini'), true);
  assert.equal(isChatCompletionModel('openai', 'o4-mini'), true);
  assert.equal(isChatCompletionModel('openai', 'text-embedding-3-large'), false);
  assert.equal(isChatCompletionModel('openai', 'omni-moderation-latest'), false);
  assert.equal(isChatCompletionModel('openai', 'tts-1'), false);
  assert.equal(isChatCompletionModel('openai', 'whisper-1'), false);
  assert.equal(isChatCompletionModel('openai', 'gpt-4o-audio-preview'), false);

  assert.equal(isChatCompletionModel('anthropic', 'claude-sonnet-4-5-20250929'), true);
  assert.equal(isChatCompletionModel('gemini', 'gemini-2.5-flash', ['generateContent']), true);
  assert.equal(isChatCompletionModel('gemini', 'text-embedding-004', ['embedContent']), false);
  assert.equal(isChatCompletionModel('gemini', 'gemini-2.5-flash-tts', ['generateContent']), false);

  const normalized = normalizeAndFilterModels('groq', [
    { id: 'whisper-large-v3' },
    { id: 'llama-guard-3-8b' },
    { id: 'llama-3.1-8b-instant' },
  ]);
  assert.deepEqual(
    normalized.map((m) => m.id),
    ['llama-3.1-8b-instant']
  );
});

test('validateChatRequest enforces message length, roles, and clamps parameters', () => {
  const empty = validateChatRequest({ providerId: 'groq', modelId: 'llama-3.3-70b-versatile', messages: [] });
  assert.equal(empty.valid, false);

  const tooLong = validateChatRequest({
    providerId: 'openai',
    modelId: 'gpt-4.1-mini',
    messages: [{ role: 'user', content: 'x'.repeat(MAX_MESSAGE_LENGTH + 1) }],
  });
  assert.equal(tooLong.valid, false);

  const valid = validateChatRequest({
    providerId: 'openai',
    modelId: 'gpt-4.1-mini',
    messages: [{ role: 'user', content: 'Hello Cairn' }],
    temperature: 9,
    maxTokens: 999999,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.sanitized?.temperature, 2);
  assert.equal(valid.sanitized?.maxTokens, 16384);

  const settings = validateSettingsPayload(
    { defaultProvider: 'anthropic', defaultModel: 'claude-sonnet-4-5-20250929', temperature: 0.4, maxTokens: 4096 },
    { defaultProvider: 'gemini', defaultModel: 'gemini-2.5-flash', temperature: 0.7, maxTokens: 2048 }
  );
  assert.equal(settings.valid, true);
  assert.equal(settings.sanitized?.defaultProvider, 'anthropic');
});

test('auth setup hashes password and rejects tampered session tokens', () => {
  const prev = process.env.APP_PASSWORD;
  delete process.env.APP_PASSWORD;

  const setupRes = setupInitialPassword('cairn-test-secret-123');
  assert.equal(setupRes.ok, true);
  assert.equal(verifyPassword('cairn-test-secret-123'), true);
  assert.equal(verifyPassword('wrong-password'), false);
  assert.equal(verifySessionToken('invalid.token'), null);

  if (prev !== undefined) process.env.APP_PASSWORD = prev;
});
