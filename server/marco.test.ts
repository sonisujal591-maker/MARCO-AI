import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import Stripe from 'stripe';
import { classifyModel, isChatCapableModel } from '../shared/modelClassifier';
import { createMarcoApp } from '../server';
import {
  executeGuestImageGeneration,
  executeGuestProviderChat,
  getGuestConfig,
  getGuestModeKeys,
  getProvidersOverviewForGuest,
  PROVIDER_ADAPTERS,
  verifyGuestByokKeyTransient,
} from './adapters';
import { type AdapterStreamEvent, ProviderFriendlyError } from './adapters/types';
import {
  authenticateEmailLogin,
  BCRYPT_COST,
  bootstrapInitialAdmin,
  checkLoginLockout,
  clearLoginLockout,
  hashPassword,
  LOCKOUT_MAX_ATTEMPTS,
  recordFailedLoginAttempt,
  setupAllowlistedAccount,
  validatePasswordRules,
  verifyPasswordHash,
} from './auth';
import {
  addAllowedEmail,
  countAdmins,
  createUserRecord,
  deleteUserConversation,
  getUserEffectivePlan,
  initDatabase,
  listUserConversations,
  resolveUserIntegrationKey,
  saveUserIntegrationKey,
  updateUserPasswordHash,
  upsertUserConversation,
  upsertUserSubscription,
} from './db';

test('password hashing uses bcrypt cost 12 and enforces email password rules', async () => {
  assert.equal(BCRYPT_COST, 12);
  assert.ok(validatePasswordRules('alice@marco.ai', 'short') !== null);
  assert.ok(validatePasswordRules('alice@marco.ai', 'Alice@Marco.ai') !== null);
  assert.equal(validatePasswordRules('alice@marco.ai', 'StrongPass#2026'), null);

  const hash = await hashPassword('StrongPass#2026');
  assert.ok(hash.startsWith('$2'));
  assert.equal(await verifyPasswordHash('StrongPass#2026', hash), true);
  assert.equal(await verifyPasswordHash('WrongPassword#1', hash), false);
});

test('bootstrap, ALLOWED_EMAILS first-time setup, password-clear reset, and per-IP/email lockout', async () => {
  initDatabase(':memory:');
  process.env.ADMIN_EMAIL = 'chief@marco.ai';
  process.env.ADMIN_PASSWORD = 'InitialAdminPassword!99';
  process.env.ALLOWED_EMAILS = 'member@marco.ai,SECOND@marco.ai';

  await bootstrapInitialAdmin();
  assert.equal(countAdmins(), 1);

  // Subsequent bootstrap with different env vars must be ignored
  process.env.ADMIN_EMAIL = 'rogue@marco.ai';
  process.env.ADMIN_PASSWORD = 'RogueAdminPassword!99';
  await bootstrapInitialAdmin();
  assert.equal(countAdmins(), 1);

  // Non-allowlisted email cannot complete setup (returns null without leaking status)
  assert.equal(await setupAllowlistedAccount('stranger@marco.ai', 'ValidPass#2026'), null);

  // Allowlisted email with no password yet succeeds and logs in
  const setupUser = await setupAllowlistedAccount('member@marco.ai', 'MemberPass#2026');
  assert.ok(setupUser);
  assert.equal(setupUser.email, 'member@marco.ai');
  assert.equal(setupUser.hasPassword, true);

  // Re-running setup on already-configured email must fail silently (returns null)
  assert.equal(await setupAllowlistedAccount('member@marco.ai', 'AnotherPass#2026'), null);

  // Admin reset clears password_hash so user can complete setup again
  addAllowedEmail('member@marco.ai', 'user', 'chief@marco.ai');
  updateUserPasswordHash(setupUser.id, null);
  assert.equal(await authenticateEmailLogin('member@marco.ai', 'MemberPass#2026'), null);

  const resetSetup = await setupAllowlistedAccount('member@marco.ai', 'BrandNewPass#2026');
  assert.ok(resetSetup);
  assert.ok(await authenticateEmailLogin('member@marco.ai', 'BrandNewPass#2026'));

  // Wrong credentials & missing email both return null
  assert.equal(await authenticateEmailLogin('chief@marco.ai', 'wrong_password_123'), null);
  assert.equal(await authenticateEmailLogin('rogue@marco.ai', 'RogueAdminPassword!99'), null);

  // Valid admin login succeeds
  const authed = await authenticateEmailLogin('chief@marco.ai', 'InitialAdminPassword!99');
  assert.ok(authed);
  assert.equal(authed.role, 'admin');

  // Lockout after 5 failed attempts per IP + Email
  for (let i = 0; i < LOCKOUT_MAX_ATTEMPTS; i++) {
    recordFailedLoginAttempt('203.0.113.10', 'chief@marco.ai');
  }
  const lockedUser = checkLoginLockout('198.51.100.1', 'chief@marco.ai');
  assert.equal(lockedUser.locked, true);
  const lockedIp = checkLoginLockout('203.0.113.10', 'other@marco.ai');
  assert.equal(lockedIp.locked, true);

  clearLoginLockout('203.0.113.10', 'chief@marco.ai');
  assert.equal(checkLoginLockout('203.0.113.10', 'chief@marco.ai').locked, false);

  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ALLOWED_EMAILS;
});

test('per-user data isolation keeps conversations and encrypted keys strictly separated', async () => {
  initDatabase(':memory:');
  process.env.SHARED_API_KEYS = 'false';

  const userA = createUserRecord({
    email: 'alpha@marco.ai',
    passwordHash: await hashPassword('AlphaPassword#2026'),
    role: 'user',
  });
  const userB = createUserRecord({
    email: 'beta@marco.ai',
    passwordHash: await hashPassword('BetaPassword#2026'),
    role: 'user',
  });

  saveUserIntegrationKey({
    userId: userA.id,
    providerId: 'openai',
    rawKey: 'sk-alpha-secret-key-9876',
  });

  assert.equal(resolveUserIntegrationKey(userA.id, 'openai').apiKey, 'sk-alpha-secret-key-9876');
  assert.equal(resolveUserIntegrationKey(userB.id, 'openai').apiKey, null);

  const now = new Date().toISOString();
  upsertUserConversation(userA.id, {
    id: 'conv-alpha-1',
    title: 'Alpha Secret',
    providerId: 'openai',
    modelId: 'gpt-4o',
    messages: [],
    createdAt: now,
    updatedAt: now,
  });

  assert.equal(listUserConversations(userA.id).length, 1);
  assert.equal(listUserConversations(userB.id).length, 0);
  assert.equal(deleteUserConversation(userB.id, 'conv-alpha-1'), false);
  assert.throws(() =>
    upsertUserConversation(userB.id, {
      id: 'conv-alpha-1',
      title: 'Hijacked',
      providerId: 'openai',
      modelId: 'gpt-4o',
      messages: [],
      createdAt: now,
      updatedAt: now,
    })
  );
});

test('classifyModel labels chat, vision, reasoning, image-gen, and hidden models accurately', () => {
  assert.equal(classifyModel('groq', 'llama-3.3-70b-versatile').capability, 'chat');
  assert.equal(classifyModel('openai', 'gpt-4.1-mini').capability, 'vision');
  assert.equal(classifyModel('openai', 'gpt-4o').capability, 'vision');
  assert.equal(classifyModel('openai', 'o3-mini').capability, 'reasoning');
  assert.equal(classifyModel('openai', 'gpt-image-1').capability, 'image-gen');
  assert.equal(classifyModel('openai', 'text-embedding-3-large').capability, 'hidden');
  assert.equal(classifyModel('openai', 'whisper-1').capability, 'hidden');
  assert.equal(classifyModel('openai', 'omni-moderation-latest').capability, 'hidden');
  assert.equal(classifyModel('groq', 'llama-guard-3-8b').capability, 'hidden');
  assert.equal(classifyModel('groq', 'deepseek-r1-distill-llama-70b').capability, 'reasoning');
  assert.equal(
    classifyModel('gemini', 'text-embedding-004', {
      supportedGenerationMethods: ['embedContent'],
    }).capability,
    'hidden'
  );
});

test('all 4 provider adapters conform to PROVIDER_ADAPTERS and handle discovery + streaming + fallback', async () => {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');

    if (req.url === '/groq/models' || req.url === '/openai/models') {
      const id = req.url.startsWith('/groq') ? 'llama-3.3-70b-versatile' : 'gpt-4o';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id, active: true }, { id: 'whisper-1', active: true }] }));
      return;
    }

    if (req.url?.startsWith('/anthropic/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'claude-sonnet-4-20250514' }] }));
      return;
    }

    if (req.url?.startsWith('/gemini/models?')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
          ],
        })
      );
      return;
    }

    if (req.url === '/groq/chat/completions') {
      const parsed = JSON.parse(bodyText) as { stream?: boolean };
      if (parsed.stream) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'This model does not support streaming.' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'Groq fallback ok' } }] }));
      return;
    }

    if (req.url === '/openai/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'OpenAI ok' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (req.url === '/anthropic/messages') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: 'Anthropic ok' },
        })}\n\n`
      );
      res.end();
      return;
    }

    if (req.url?.includes('/gemini/models/gemini-2.5-flash:streamGenerateContent')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Thought', thought: true }] } }],
        })}\n\n`
      );
      res.write(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Gemini ok' }] } }],
        })}\n\n`
      );
      res.end();
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  process.env.GROQ_API_BASE = `http://127.0.0.1:${port}/groq`;
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${port}/openai`;
  process.env.ANTHROPIC_API_BASE = `http://127.0.0.1:${port}/anthropic`;
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${port}/gemini`;

  try {
    const cases: Array<{
      id: 'groq' | 'openai' | 'anthropic' | 'gemini';
      modelId: string;
      expectedText: string;
      expectFallback: boolean;
    }> = [
      { id: 'groq', modelId: 'llama-3.3-70b-versatile', expectedText: 'Groq fallback ok', expectFallback: true },
      { id: 'openai', modelId: 'gpt-4o', expectedText: 'OpenAI ok', expectFallback: false },
      { id: 'anthropic', modelId: 'claude-sonnet-4-20250514', expectedText: 'Anthropic ok', expectFallback: false },
      { id: 'gemini', modelId: 'gemini-2.5-flash', expectedText: 'Gemini ok', expectFallback: false },
    ];

    for (const c of cases) {
      const adapter = PROVIDER_ADAPTERS[c.id];
      const disc = await adapter.discoverModels('test_key_1234567890');
      assert.equal(disc.models[0].id, c.modelId);

      let out = '';
      const streamRes = await adapter.streamChat({
        apiKey: 'test_key_1234567890',
        modelId: c.modelId,
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 0.7,
        maxTokens: 128,
        topP: 1,
        onText: (t) => {
          out += t;
        },
      });
      assert.equal(out, c.expectedText);
      assert.equal(streamRes.usedNonStreamingFallback, c.expectFallback);
    }
  } finally {
    delete process.env.GROQ_API_BASE;
    delete process.env.OPENAI_API_BASE;
    delete process.env.ANTHROPIC_API_BASE;
    delete process.env.GEMINI_API_BASE;
    server.close();
  }
});

test('guest mode policies (byok/none/admin), zero-secret overview, transient BYOK, and image restriction', async () => {
  initDatabase(':memory:');

  const server = http.createServer((req, res) => {
    if (req.url === '/openai/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gpt-4o', active: true }] }));
      return;
    }
    if (req.url === '/openai/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Guest chat ok' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${port}/openai`;

  try {
    // Defaults: byok, 20 req/hr, 5 MB max upload, no image/web-search
    delete process.env.GUEST_MODE_KEYS;
    delete process.env.GUEST_RATE_LIMIT;
    delete process.env.GUEST_ENABLE_IMAGE_GEN;
    delete process.env.GUEST_ENABLE_WEB_SEARCH;
    delete process.env.GUEST_ALLOW_LARGE_UPLOADS;

    assert.equal(getGuestModeKeys(), 'byok');
    const cfg = getGuestConfig();
    assert.equal(cfg.rateLimitPerHour, 20);
    assert.equal(cfg.allowImageGen, false);
    assert.equal(cfg.allowWebSearch, false);
    assert.equal(cfg.maxUploadBytes, 5 * 1024 * 1024);

    // Custom rate limit + "none" rejects guest chat with friendly message
    process.env.GUEST_MODE_KEYS = 'none';
    process.env.GUEST_RATE_LIMIT = '45';
    assert.equal(getGuestConfig().rateLimitPerHour, 45);
    await assert.rejects(
      () =>
        executeGuestProviderChat('openai', {
          modelId: 'gpt-4o',
          messages: [{ role: 'user', content: 'hello' }],
          temperature: 0.7,
          maxTokens: 64,
          topP: 1,
          byokKey: 'sk-ignored-when-none-123456',
          onText: () => undefined,
        }),
      /Sign in or add your own API key in Settings to chat\./
    );

    // "byok" requires per-request key and never exposes server secrets
    process.env.GUEST_MODE_KEYS = 'byok';
    await assert.rejects(
      () =>
        executeGuestProviderChat('openai', {
          modelId: 'gpt-4o',
          messages: [{ role: 'user', content: 'hello' }],
          temperature: 0.7,
          maxTokens: 64,
          topP: 1,
          onText: () => undefined,
        }),
      /Add your API key in Settings to chat/
    );

    const transientSummary = await verifyGuestByokKeyTransient('openai', 'sk-guest-byok-secret-9999');
    assert.equal(transientSummary.connected, true);
    assert.equal(transientSummary.source, 'none');
    assert.equal(transientSummary.last4, undefined);
    assert.equal(transientSummary.models[0].id, 'gpt-4o');

    let byokOut = '';
    await executeGuestProviderChat('openai', {
      modelId: 'gpt-4o',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.7,
      maxTokens: 64,
      topP: 1,
      byokKey: 'sk-guest-byok-secret-9999',
      onText: (t) => {
        byokOut += t;
      },
    });
    assert.equal(byokOut, 'Guest chat ok');

    // Guest image generation blocked in byok mode
    await assert.rejects(
      () => executeGuestImageGeneration({ prompt: 'sunset', size: '1024x1024' }),
      /Sign in to use image generation\./
    );

    // "admin" uses server env var without ever leaking last4 in getProvidersOverviewForGuest
    process.env.GUEST_MODE_KEYS = 'admin';
    process.env.OPENAI_API_KEY = 'sk-admin-secret-abcd';
    const guestProviders = await getProvidersOverviewForGuest(true);
    const openAiProv = guestProviders.find((p) => p.id === 'openai');
    assert.ok(openAiProv);
    assert.equal(openAiProv.connected, true);
    assert.equal(openAiProv.source, 'env');
    assert.equal(openAiProv.last4, undefined);

    let adminGuestOut = '';
    await executeGuestProviderChat('openai', {
      modelId: 'gpt-4o',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.7,
      maxTokens: 64,
      topP: 1,
      onText: (t) => {
        adminGuestOut += t;
      },
    });
    assert.equal(adminGuestOut, 'Guest chat ok');
  } finally {
    delete process.env.OPENAI_API_BASE;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GUEST_MODE_KEYS;
    delete process.env.GUEST_RATE_LIMIT;
    server.close();
  }
});

test('adapter.stream async iterators parse OpenAI (incl. gpt-5/o3), Groq <think>, Anthropic, and Gemini SSE chunks cleanly', async () => {
  const capturedBodies: Record<string, Record<string, unknown>> = {};
  const capturedHeaders: Record<string, Record<string, string | string[] | undefined>> = {};

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');

    if (req.url === '/openai/chat/completions') {
      const payload = JSON.parse(bodyText) as Record<string, unknown>;
      capturedBodies[String(payload.model)] = payload;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'world' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (req.url === '/groq/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<think>step 1' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '</think>Final hi' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (req.url === '/anthropic/messages') {
      capturedHeaders.anthropic = req.headers;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 4 } } })}\n\n`);
      res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Checking...' } })}\n\n`);
      res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Claude hi' } })}\n\n`);
      res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 3 } })}\n\n`);
      res.end();
      return;
    }

    if (req.url?.includes('/gemini/models/gemini-2.5-flash:streamGenerateContent')) {
      capturedHeaders.gemini = req.headers;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Thinking...', thought: true }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini hi' }] } }], usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 2 } })}\n\n`);
      res.end();
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${port}/openai`;
  process.env.GROQ_API_BASE = `http://127.0.0.1:${port}/groq`;
  process.env.ANTHROPIC_API_BASE = `http://127.0.0.1:${port}/anthropic`;
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${port}/gemini`;

  async function collect(iter: AsyncIterable<AdapterStreamEvent>) {
    const events: AdapterStreamEvent[] = [];
    for await (const ev of iter) events.push(ev);
    return events;
  }

  try {
    // OpenAI gpt-5 reasoning payload omits temperature & uses max_completion_tokens
    const gpt5Events = await collect(
      PROVIDER_ADAPTERS.openai.stream([{ role: 'user', content: 'hi' }], 'gpt-5', {
        apiKey: 'sk-test',
        temperature: 0.7,
        maxTokens: 256,
        topP: 0.9,
      })
    );
    assert.equal(capturedBodies['gpt-5'].max_completion_tokens, 256);
    assert.equal('max_tokens' in capturedBodies['gpt-5'], false);
    assert.equal('temperature' in capturedBodies['gpt-5'], false);
    assert.equal(
      gpt5Events
        .filter((e) => e.type === 'token')
        .map((e) => (e as { type: 'token'; text: string }).text)
        .join(''),
      'Hello world'
    );
    const gpt5Done = gpt5Events.find((e) => e.type === 'done');
    assert.equal(gpt5Done?.type === 'done' && gpt5Done.promptTokens, 5);

    // OpenAI standard gpt-4o-mini sends temperature & max_tokens
    await collect(
      PROVIDER_ADAPTERS.openai.stream([{ role: 'user', content: 'hi' }], 'gpt-4o-mini', {
        apiKey: 'sk-test',
        temperature: 0.7,
        maxTokens: 128,
        topP: 1,
      })
    );
    assert.equal(capturedBodies['gpt-4o-mini'].max_tokens, 128);
    assert.equal(capturedBodies['gpt-4o-mini'].temperature, 0.7);

    // Groq splits <think> reasoning from token output
    const groqEvents = await collect(
      PROVIDER_ADAPTERS.groq.stream([{ role: 'user', content: 'hi' }], 'deepseek-r1-distill-llama-70b', {
        apiKey: 'gsk-test',
        temperature: 0.7,
        maxTokens: 128,
        topP: 1,
      })
    );
    assert.equal(
      groqEvents
        .filter((e) => e.type === 'reasoning')
        .map((e) => (e as { type: 'reasoning'; text: string }).text)
        .join(''),
      'step 1'
    );
    assert.equal(
      groqEvents
        .filter((e) => e.type === 'token')
        .map((e) => (e as { type: 'token'; text: string }).text)
        .join(''),
      'Final hi'
    );

    // Anthropic uses x-api-key + anthropic-version 2023-06-01
    const anthropicEvents = await collect(
      PROVIDER_ADAPTERS.anthropic.stream([{ role: 'user', content: 'hi' }], 'claude-sonnet-4-20250514', {
        apiKey: 'sk-ant-test',
        temperature: 0.7,
        maxTokens: 128,
        topP: 1,
      })
    );
    assert.equal(capturedHeaders.anthropic['x-api-key'], 'sk-ant-test');
    assert.equal(capturedHeaders.anthropic['anthropic-version'], '2023-06-01');
    assert.equal(
      anthropicEvents
        .filter((e) => e.type === 'token')
        .map((e) => (e as { type: 'token'; text: string }).text)
        .join(''),
      'Claude hi'
    );

    // Gemini uses x-goog-api-key + ?alt=sse
    const geminiEvents = await collect(
      PROVIDER_ADAPTERS.gemini.stream([{ role: 'user', content: 'hi' }], 'gemini-2.5-flash', {
        apiKey: 'AIza-test',
        temperature: 0.7,
        maxTokens: 128,
        topP: 1,
      })
    );
    assert.equal(capturedHeaders.gemini['x-goog-api-key'], 'AIza-test');
    assert.equal(
      geminiEvents
        .filter((e) => e.type === 'token')
        .map((e) => (e as { type: 'token'; text: string }).text)
        .join(''),
      'Gemini hi'
    );
  } finally {
    delete process.env.OPENAI_API_BASE;
    delete process.env.GROQ_API_BASE;
    delete process.env.ANTHROPIC_API_BASE;
    delete process.env.GEMINI_API_BASE;
    server.close();
  }
});

test('provider error mapping translates 401/403, 429, 404, and network failures to friendly messages without raw JSON', async () => {
  let nextStatus = 401;
  const server = http.createServer((_req, res) => {
    res.writeHead(nextStatus, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'INTERNAL_SECRET_RAW_JSON_TRACE' } }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${port}/openai`;

  try {
    const statuses: Array<[number, string]> = [
      [401, 'API key is invalid or has no access. Check it in Settings.'],
      [403, 'API key is invalid or has no access. Check it in Settings.'],
      [429, 'Rate limit or credit limit reached for this provider. Try another model or add credit.'],
      [404, 'This model is not available for your key. Pick another model.'],
    ];

    for (const [status, expectedMsg] of statuses) {
      nextStatus = status;
      await assert.rejects(
        async () => {
          for await (const _ev of PROVIDER_ADAPTERS.openai.stream(
            [{ role: 'user', content: 'hi' }],
            'gpt-4o-mini',
            { apiKey: 'sk-bad', temperature: 0.7, maxTokens: 32, topP: 1 }
          )) {
            // consume
          }
        },
        (err: unknown) =>
          err instanceof ProviderFriendlyError &&
          err.message === expectedMsg &&
          !err.message.includes('INTERNAL_SECRET_RAW_JSON_TRACE')
      );
    }

    // Unreachable port -> friendly network error
    process.env.OPENAI_API_BASE = 'http://127.0.0.1:1/openai';
    await assert.rejects(
      async () => {
        for await (const _ev of PROVIDER_ADAPTERS.openai.stream(
          [{ role: 'user', content: 'hi' }],
          'gpt-4o-mini',
          { apiKey: 'sk-bad', temperature: 0.7, maxTokens: 32, topP: 1 }
        )) {
          // consume
        }
      },
      (err: unknown) =>
        err instanceof ProviderFriendlyError &&
        err.message === 'Could not reach the provider. Retry in a moment.'
    );
  } finally {
    delete process.env.OPENAI_API_BASE;
    server.close();
  }
});

test('OpenAI and cross-provider model filters exclude non-chat endpoints from chat selection', () => {
  const allowedChatIds: Array<['openai' | 'groq', string]> = [
    ['openai', 'gpt-4o-mini'],
    ['openai', 'gpt-5'],
    ['openai', 'o3-mini'],
    ['openai', 'o4-mini'],
    ['groq', 'llama-3.3-70b-versatile'],
  ];
  for (const [providerId, id] of allowedChatIds) {
    const classified = classifyModel(providerId, id);
    assert.equal(isChatCapableModel(classified), true, `${providerId}:${id} should be chat-capable`);
  }

  const excludedNonChatIds: Array<['openai' | 'groq', string]> = [
    ['openai', 'gpt-4o-audio-preview'],
    ['openai', 'gpt-4o-realtime-preview'],
    ['openai', 'gpt-4o-transcribe'],
    ['openai', 'gpt-4o-mini-tts'],
    ['openai', 'whisper-1'],
    ['openai', 'text-embedding-3-large'],
    ['openai', 'omni-moderation-latest'],
    ['openai', 'dall-e-3'],
    ['openai', 'gpt-image-1'],
    ['openai', 'babbage-002'],
    ['groq', 'llama-guard-3-8b'],
    ['groq', 'prompt-guard-86m'],
    ['groq', 'distil-whisper-large-v3-en'],
    ['groq', 'playai-tts'],
  ];
  for (const [providerId, id] of excludedNonChatIds) {
    const classified = classifyModel(providerId, id);
    assert.equal(isChatCapableModel(classified), false, `${providerId}:${id} must be excluded from chat dropdown`);
  }
});

test('subscription plans enforce daily chat limits, webhook signature & idempotency, and Pro gating for image gen and uploads', async () => {
  initDatabase(':memory:');
  process.env.SESSION_SECRET = 'test_session_secret_0123456789abcdef';
  process.env.ENCRYPTION_KEY = 'test_encryption_key_0123456789abcdef';
  process.env.FREE_DAILY_LIMIT = '2';
  process.env.PRO_DAILY_LIMIT = '1000';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret_12345';

  let providerChatCalls = 0;
  let providerImageCalls = 0;

  const mockProvider = http.createServer((req, res) => {
    if (req.url === '/openai/chat/completions') {
      providerChatCalls++;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Ok' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    if (req.url === '/openai/images/generations') {
      providerImageCalls++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: Buffer.from('png').toString('base64') }] }));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => mockProvider.listen(0, '127.0.0.1', () => resolve()));
  const { port: providerPort } = mockProvider.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${providerPort}/openai`;

  const app = await createMarcoApp({ attachFrontend: false, skipDbInit: true });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    const freeUser = createUserRecord({
      email: 'freeuser@marco.ai',
      passwordHash: await hashPassword('FreeUserPass#2026'),
      role: 'user',
    });
    const adminUser = createUserRecord({
      email: 'billingadmin@marco.ai',
      passwordHash: await hashPassword('AdminUserPass#2026'),
      role: 'admin',
    });

    saveUserIntegrationKey({
      userId: freeUser.id,
      providerId: 'openai',
      rawKey: 'sk-free-user-personal-key-1234',
    });

    // Sign in freeUser
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({ email: 'freeuser@marco.ai', password: 'FreeUserPass#2026' }),
    });
    assert.equal(loginRes.status, 200);
    const cookieHeader = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookieHeader.includes('marco_session='));

    const authHeaders = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'marco-ai',
      Cookie: cookieHeader,
    };

    // Unauthenticated /api/billing/me -> 401
    const unauthBilling = await fetch(`${baseUrl}/api/billing/me`);
    assert.equal(unauthBilling.status, 401);

    // 1. Free plan gating: Web Search 403, Image Gen 403, >5 MB upload 413
    const webSearchBlocked = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
        useWebSearch: true,
      }),
    });
    assert.equal(webSearchBlocked.status, 403);
    assert.equal(((await webSearchBlocked.json()) as { code: string }).code, 'PRO_PLAN_REQUIRED');

    const imgBlocked = await fetch(`${baseUrl}/api/image`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ providerId: 'openai', prompt: 'copper torus' }),
    });
    assert.equal(imgBlocked.status, 403);
    assert.equal(((await imgBlocked.json()) as { code: string }).code, 'PRO_PLAN_REQUIRED');
    assert.equal(providerImageCalls, 0);

    const bigForm = new FormData();
    bigForm.append(
      'files',
      new Blob([Buffer.alloc(6 * 1024 * 1024, 65)], { type: 'text/plain' }),
      'oversized.txt'
    );
    const freeUploadRes = await fetch(`${baseUrl}/api/files/extract`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: cookieHeader },
      body: bigForm,
    });
    assert.equal(freeUploadRes.status, 413);
    assert.equal(((await freeUploadRes.json()) as { code: string }).code, 'FREE_FILE_TOO_LARGE');

    // 2. Daily limit enforcement (FREE_DAILY_LIMIT=2): 2 chats pass, 3rd gets 429 BEFORE provider call
    for (let i = 0; i < 2; i++) {
      const chatRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          providerId: 'openai',
          modelId: 'gpt-4o-mini',
          messages: [{ role: 'user', content: `hi ${i}` }],
        }),
      });
      assert.equal(chatRes.status, 200);
      await chatRes.text();
    }
    assert.equal(providerChatCalls, 2);

    const thirdChatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi over limit' }],
      }),
    });
    assert.equal(thirdChatRes.status, 429);
    const limitPayload = (await thirdChatRes.json()) as { code: string; error: string };
    assert.equal(limitPayload.code, 'DAILY_LIMIT_REACHED');
    assert.equal(limitPayload.error, 'Daily limit reached. Upgrade to Pro for more messages.');
    assert.equal(providerChatCalls, 2);

    // 3. Webhook signature rejection
    const badSigRes = await fetch(`${baseUrl}/api/billing/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': 't=12345,v1=deadbeef',
      },
      body: JSON.stringify({ id: 'evt_bad', type: 'checkout.session.completed', data: { object: {} } }),
    });
    assert.equal(badSigRes.status, 400);
    assert.equal(getUserEffectivePlan(freeUser.id).plan, 'free');

    // 4. Signed webhook upgrade & idempotency
    const stripeHelper = new Stripe('stripe_test_sig_helper');
    const checkoutPayload = JSON.stringify({
      id: 'evt_checkout_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_1',
          object: 'checkout.session',
          client_reference_id: freeUser.id,
          metadata: { userId: freeUser.id },
          customer: 'cus_secret_999',
          subscription: 'sub_secret_999',
        },
      },
    });
    const sig1 = stripeHelper.webhooks.generateTestHeaderString({
      payload: checkoutPayload,
      secret: process.env.STRIPE_WEBHOOK_SECRET!,
    });

    const whOk = await fetch(`${baseUrl}/api/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig1 },
      body: checkoutPayload,
    });
    assert.equal(whOk.status, 200);
    assert.equal(((await whOk.json()) as { duplicate?: boolean }).duplicate, false);
    assert.equal(getUserEffectivePlan(freeUser.id).plan, 'pro');

    // Re-send same event ID -> idempotent duplicate: true
    const whDup = await fetch(`${baseUrl}/api/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig1 },
      body: checkoutPayload,
    });
    assert.equal(whDup.status, 200);
    assert.equal(((await whDup.json()) as { duplicate?: boolean }).duplicate, true);

    // Verify /api/billing/me reflects Pro + omits Stripe IDs
    const proBillingRes = await fetch(`${baseUrl}/api/billing/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(proBillingRes.status, 200);
    const proBillingText = await proBillingRes.text();
    assert.equal(proBillingText.includes('cus_secret_999'), false);
    assert.equal(proBillingText.includes('sub_secret_999'), false);
    const proBilling = JSON.parse(proBillingText) as {
      plan: string;
      dailyLimit: number;
      canUseImageGen: boolean;
      hasStripeCustomer: boolean;
    };
    assert.equal(proBilling.plan, 'pro');
    assert.equal(proBilling.dailyLimit, 1000);
    assert.equal(proBilling.canUseImageGen, true);
    assert.equal(proBilling.hasStripeCustomer, true);

    // 5. On Pro, chat resumes, 6 MB upload succeeds, and image gen passes gate
    const proChatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'pro message' }],
      }),
    });
    assert.equal(proChatRes.status, 200);
    await proChatRes.text();
    assert.equal(providerChatCalls, 3);

    const proUploadRes = await fetch(`${baseUrl}/api/files/extract`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: cookieHeader },
      body: bigForm,
    });
    assert.equal(proUploadRes.status, 200);

    const proImgRes = await fetch(`${baseUrl}/api/image`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ providerId: 'openai', prompt: 'copper torus' }),
    });
    assert.equal(proImgRes.status, 200);
    assert.equal(providerImageCalls, 1);

    // 6. Admin user roster shows plan/status without Stripe IDs, and invoice.payment_failed downgrades effective plan
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({ email: adminUser.email, password: 'AdminUserPass#2026' }),
    });
    const adminCookie = (adminLoginRes.headers.get('set-cookie') || '').split(';')[0];
    const rosterRes = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(rosterRes.status, 200);
    const rosterText = await rosterRes.text();
    assert.equal(rosterText.includes('cus_secret_999'), false);
    assert.equal(rosterText.includes('sub_secret_999'), false);

    const failPayload = JSON.stringify({
      id: 'evt_pay_fail_1',
      object: 'event',
      type: 'invoice.payment_failed',
      data: {
        object: {
          id: 'in_test_1',
          object: 'invoice',
          customer: 'cus_secret_999',
          subscription: 'sub_secret_999',
        },
      },
    });
    const sigFail = stripeHelper.webhooks.generateTestHeaderString({
      payload: failPayload,
      secret: process.env.STRIPE_WEBHOOK_SECRET!,
    });
    const whFail = await fetch(`${baseUrl}/api/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sigFail },
      body: failPayload,
    });
    assert.equal(whFail.status, 200);
    assert.equal(getUserEffectivePlan(freeUser.id).plan, 'free');

    // Suppress unused helper warning if upsertUserSubscription check isn't directly called
    upsertUserSubscription({ userId: adminUser.id, plan: 'free', status: 'free' });
  } finally {
    delete process.env.OPENAI_API_BASE;
    delete process.env.FREE_DAILY_LIMIT;
    delete process.env.PRO_DAILY_LIMIT;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    apiServer.close();
    mockProvider.close();
  }
});


