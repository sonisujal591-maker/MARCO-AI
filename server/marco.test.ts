import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { classifyModel } from '../shared/modelClassifier';
import {
  executeGuestImageGeneration,
  executeGuestProviderChat,
  getGuestConfig,
  getGuestModeKeys,
  getProvidersOverviewForGuest,
  PROVIDER_ADAPTERS,
  verifyGuestByokKeyTransient,
} from './adapters';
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
  initDatabase,
  listUserConversations,
  resolveUserIntegrationKey,
  saveUserIntegrationKey,
  updateUserPasswordHash,
  upsertUserConversation,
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
      /Sign in or add your own API key in Settings to chat\./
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
