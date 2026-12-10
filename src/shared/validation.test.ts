import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_PROVIDERS, ALL_MODELS, getModelMeta, getProviderMeta, mergeDiscoveredModels } from './providers';
import { AI_TOOLS, buildPromptFromToolInputs, filterTools, modelSupportsImageOutput } from './tools';
import {
  MAX_PDF_BYTES,
  sanitizeText,
  validateAuthInput,
  validateChatTurn,
  validateProviderConfigInput,
  validateSandboxInput,
  validateSettingsInput,
  validateToolExecution,
} from './validation';

test('AI_TOOLS contains all 31 unique tools across 5 categories', () => {
  assert.equal(AI_TOOLS.length, 31);
  const ids = new Set(AI_TOOLS.map((t) => t.id));
  assert.equal(ids.size, 31);

  assert.equal(filterTools('writing', '').length, 9);
  assert.equal(filterTools('social', '').length, 8);
  assert.equal(filterTools('productivity', '').length, 8);
  assert.equal(filterTools('utilities', '').length, 5);
  assert.equal(filterTools('image', '').length, 1);
});

test('filterTools filters by search query across name and description', () => {
  const yt = filterTools('all', 'youtube');
  assert.equal(yt.length, 2);
  assert.ok(yt.some((t) => t.id === 'youtube-title'));
  assert.ok(yt.some((t) => t.id === 'youtube-description'));
});

test('validateToolExecution rejects empty required fields and enforces PDF limits', () => {
  const blogInvalid = validateToolExecution('blog-generator', { prompt: '' });
  assert.equal(blogInvalid.valid, false);
  assert.ok(blogInvalid.errors.prompt);

  const blogValid = validateToolExecution('blog-generator', {
    prompt: 'Async architecture reviews for remote engineering teams',
    keywords: 'async, remote',
  });
  assert.equal(blogValid.valid, true);

  const badPdf = validateToolExecution('pdf-summarizer', {}, {
    name: 'notes.txt',
    mimeType: 'text/plain',
    sizeBytes: 1200,
    base64Data: 'abc',
  });
  assert.equal(badPdf.valid, false);
  assert.ok(badPdf.errors.file);

  const oversizedPdf = validateToolExecution('pdf-summarizer', {}, {
    name: 'huge.pdf',
    mimeType: 'application/pdf',
    sizeBytes: MAX_PDF_BYTES + 10,
    base64Data: 'abc',
  });
  assert.equal(oversizedPdf.valid, false);
});

test('image model capability check blocks text-only model for image tool', () => {
  assert.equal(modelSupportsImageOutput('gemini-2.5-flash'), false);
  assert.equal(modelSupportsImageOutput('gemini-3.1-flash-lite-image'), true);

  const textModelAttempt = validateToolExecution('ai-image', {
    prompt: 'Minimalist studio desk in daylight',
    model: 'gemini-2.5-flash',
  });
  assert.equal(textModelAttempt.valid, false);
  assert.ok(textModelAttempt.errors.model);
});

test('mergeDiscoveredModels strictly returns only discovered models when non-empty', () => {
  const merged = mergeDiscoveredModels('openai', ['gpt-4.1-mini']);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'gpt-4.1-mini');
  assert.equal(merged.some((m) => m.id === 'gpt-4o'), false);
});

test('buildPromptFromToolInputs formats tool fields cleanly', () => {
  const tool = AI_TOOLS.find((t) => t.id === 'ai-translator')!;
  const built = buildPromptFromToolInputs(tool, {
    prompt: 'Good morning',
    sourceLanguage: 'English',
    targetLanguage: 'Spanish',
    register: 'Formal / Business',
  });
  assert.ok(built.includes('AI Translator'));
  assert.ok(built.includes('Spanish'));
});

test('validateChatTurn, validateAuthInput, and validateSettingsInput enforce boundaries', () => {
  assert.equal(validateChatTurn({ messages: [] }).valid, false);
  assert.equal(
    validateChatTurn({ messages: [{ role: 'user', content: 'Explain rate limiting' }] }).valid,
    true
  );

  assert.equal(
    validateAuthInput('register', {
      name: 'Nora Lin',
      email: 'nora@cairn.studio',
      password: 'password123',
    }).valid,
    true
  );

  const settingsOk = validateSettingsInput({
    workspaceName: 'Cairn Studio',
    theme: 'light',
    defaultTone: 'Professional',
    defaultLanguage: 'English',
    defaultProvider: 'anthropic',
    defaultModel: 'claude-sonnet-4-5-20250929',
    perToolModels: {
      'ai-writer': { providerId: 'openai', modelId: 'gpt-4.1-mini' },
    },
    requestTimeoutMs: 28000,
    persistHistoryOnServer: true,
  });
  assert.equal(settingsOk.valid, true);
  assert.equal(settingsOk.sanitized?.defaultProvider, 'anthropic');
  assert.equal(settingsOk.sanitized?.perToolModels['ai-writer']?.modelId, 'gpt-4.1-mini');
  assert.equal(sanitizeText('  clean\u0000text ', 20), 'cleantext');
});

test('AI_PROVIDERS registry contains all 10 genuine providers and valid capability flags', () => {
  const providerIds = AI_PROVIDERS.map((p) => p.id);
  assert.deepEqual(providerIds, [
    'gemini',
    'anthropic',
    'openai',
    'deepseek',
    'groq',
    'openrouter',
    'nvidia',
    'cerebras',
    'mistral',
    'xai',
  ]);
  assert.ok(ALL_MODELS.length >= 27);
  assert.equal(getModelMeta('o4-mini', 'openai')?.supportsTemperature, false);
  assert.equal(getModelMeta('deepseek-reasoner', 'deepseek')?.supportsTemperature, false);
  assert.equal(getModelMeta('grok-3-latest', 'xai')?.supportsTemperature, true);
  assert.equal(getProviderMeta('anthropic')?.defaultModelId, 'claude-sonnet-4-5-20250929');
  assert.equal(getProviderMeta('xai')?.defaultModelId, 'grok-3-latest');
  assert.equal(
    getProviderMeta('gemini')?.defaultBaseUrl,
    'https://generativelanguage.googleapis.com/v1beta/openai/'
  );
});

test('validateProviderConfigInput silently cleans whitespace/quotes/Bearer and validates keys', () => {
  const badProvider = validateProviderConfigInput({
    providerId: 'unknown',
    selectedModelId: 'model',
    storageMode: 'session_only',
  });
  assert.equal(badProvider.valid, false);
  assert.ok(badProvider.errors.providerId);

  const cleanedKey = validateProviderConfigInput({
    providerId: 'openai',
    apiKey: '  "Bearer sk-clean \n key\t123456"  ',
    selectedModelId: 'gpt-4.1-mini',
    storageMode: 'session_only',
  });
  assert.equal(cleanedKey.valid, true);
  assert.equal(cleanedKey.sanitized?.apiKey, 'sk-cleankey123456');

  const tooShort = validateProviderConfigInput({
    providerId: 'openai',
    apiKey: '  "Bearer abc" ',
    selectedModelId: 'gpt-4.1-mini',
    storageMode: 'session_only',
  });
  assert.equal(tooShort.valid, false);
  assert.ok(tooShort.errors.apiKey);

  const valid = validateProviderConfigInput({
    providerId: 'anthropic',
    apiKey: 'sk-ant-test-valid-key-123456',
    selectedModelId: 'claude-sonnet-4-5-20250929',
    storageMode: 'encrypted_vault',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.sanitized?.providerId, 'anthropic');
  assert.equal(valid.sanitized?.storageMode, 'encrypted_vault');
});

test('validateSandboxInput enforces prompt requirement, clamps parameters, and rejects image models', () => {
  const missingPrompt = validateSandboxInput({
    providerId: 'groq',
    modelId: 'llama-3.1-8b-instant',
    prompt: '   ',
  });
  assert.equal(missingPrompt.valid, false);
  assert.ok(missingPrompt.errors.prompt);

  const imageModelRejected = validateSandboxInput({
    providerId: 'gemini',
    modelId: 'gemini-3.1-flash-lite-image',
    prompt: 'Hello world',
  });
  assert.equal(imageModelRejected.valid, false);
  assert.ok(imageModelRejected.errors.modelId);

  const clamped = validateSandboxInput({
    providerId: 'openai',
    modelId: 'gpt-4.1-mini',
    prompt: 'Summarize clean architecture',
    temperature: 9,
    maxOutputTokens: 999999,
    topP: -2,
    timeoutMs: 1000,
    stream: true,
  });
  assert.equal(clamped.valid, true);
  assert.equal(clamped.sanitized?.temperature, 2);
  assert.equal(clamped.sanitized?.topP, 0.05);
  assert.equal(clamped.sanitized?.timeoutMs, 5000);
  assert.ok((clamped.sanitized?.maxOutputTokens ?? 0) <= 16384);
});

import { detectApiKeyProvider, sanitizeRawApiKey } from './keyDetection';
import { validateCustomBaseUrl } from './validation';

test('detectApiKeyProvider sanitizes dirty pasted keys and identifies all major providers accurately', () => {
  assert.equal(
    sanitizeRawApiKey('  "Bearer AIza\u200BSyDemo\nGemini\tKey12345"  '),
    'AIzaSyDemoGeminiKey12345'
  );

  const gem = detectApiKeyProvider('  "Bearer AIzaSyDemoGeminiKey123456789012345\n"  ');
  assert.equal(gem.primaryProviderId, 'gemini');
  assert.equal(gem.confidence, 'high');
  assert.equal(gem.defaultBaseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai/');
  assert.equal(gem.defaultModelId, 'gemini-2.5-flash');

  const nv = detectApiKeyProvider('nvapi-DemoNvidiaKey1234567890');
  assert.equal(nv.primaryProviderId, 'nvidia');
  assert.equal(nv.defaultBaseUrl, 'https://integrate.api.nvidia.com/v1');

  const cb = detectApiKeyProvider('csk-DemoCerebrasKey1234567890');
  assert.equal(cb.primaryProviderId, 'cerebras');
  assert.equal(cb.defaultBaseUrl, 'https://api.cerebras.ai/v1');

  const ant = detectApiKeyProvider('sk-ant-api03-DemoAnthropicKey1234567890');
  assert.equal(ant.primaryProviderId, 'anthropic');
  assert.equal(ant.confidence, 'high');

  const or = detectApiKeyProvider('sk-or-v1-DemoOpenRouterKey123456789012345');
  assert.equal(or.primaryProviderId, 'openrouter');
  assert.equal(or.confidence, 'high');

  const groq = detectApiKeyProvider('gsk_DemoGroqKey1234567890123456');
  assert.equal(groq.primaryProviderId, 'groq');
  assert.equal(groq.confidence, 'high');

  const oai = detectApiKeyProvider('sk-proj-DemoOpenAiKey12345678901234');
  assert.equal(oai.primaryProviderId, 'openai');
  assert.equal(oai.confidence, 'high');

  const hexSk = detectApiKeyProvider('sk-0123456789abcdef0123456789abcdef');
  assert.equal(hexSk.confidence, 'ambiguous');
  assert.ok(hexSk.candidateProviders.includes('deepseek'));
  assert.ok(hexSk.candidateProviders.includes('openai'));

  const xai = detectApiKeyProvider('xai-DemoGrokKey123456789012345');
  assert.equal(xai.primaryProviderId, 'xai');
  assert.equal(xai.confidence, 'high');
  assert.equal(xai.endpointPreview, 'https://api.x.ai/v1/models');

  const systemOnlyRejected = validateSandboxInput({
    providerId: 'xai',
    modelId: 'grok-3-latest',
    temperature: 0,
    stream: false,
    messages: [
      { role: 'system', content: 'You are Grok, a chatbot inspired by the Hitchhikers Guide to the Galaxy.' },
      { role: 'system', content: 'You are Grok, a chatbot inspired by the Hitchhikers Guide to the Galaxy.' },
    ],
  });
  assert.equal(systemOnlyRejected.valid, false);
  assert.ok(systemOnlyRejected.errors.prompt?.includes('system messages'));

  const validJsonMessages = validateSandboxInput({
    providerId: 'xai',
    modelId: 'grok-3-latest',
    temperature: 0,
    stream: false,
    messages: [
      { role: 'system', content: 'You are Grok, a chatbot inspired by the Hitchhikers Guide to the Galaxy.' },
      { role: 'user', content: 'Hello world' },
    ],
  });
  assert.equal(validJsonMessages.valid, true);
  assert.equal(validJsonMessages.sanitized?.temperature, 0);
  assert.equal(validJsonMessages.sanitized?.stream, false);
  assert.equal(validJsonMessages.sanitized?.messages?.length, 2);

  const unknown = detectApiKeyProvider('custom_token_abc_999999');
  assert.equal(unknown.confidence, 'unknown');
  assert.equal(unknown.primaryProviderId, 'custom');
});

test('validateCustomBaseUrl enforces HTTPS and blocks SSRF loopback/private targets', () => {
  assert.equal(validateCustomBaseUrl('https://api.together.xyz/v1/').url, 'https://api.together.xyz/v1');
  assert.equal(validateCustomBaseUrl('http://api.together.xyz/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://127.0.0.1/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://localhost:8080/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateCustomBaseUrl('https://10.0.0.5/v1').valid, false);
  assert.equal(validateCustomBaseUrl('https://192.168.1.10/v1').valid, false);
});
