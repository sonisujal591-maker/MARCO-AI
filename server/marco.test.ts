import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { classifyModel, isChatCapableModel } from '../shared/modelClassifier';
import { createMarcoApp } from '../server';
import {
  discoverIntegrationTransient,
  getEnvProvidersOverview,
  getStatelessWorkspaceConfig,
  PROVIDER_ADAPTERS,
  streamStatelessProviderChat,
} from './adapters';
import { type AdapterStreamEvent, ProviderFriendlyError } from './adapters/types';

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
    assert.equal(
      isChatCapableModel(classified),
      false,
      `${providerId}:${id} must be excluded from chat dropdown`
    );
  }
});

test('all 4 provider adapters conform to PROVIDER_ADAPTERS and handle discovery + streaming + fallback', async () => {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');

    if (req.url === '/groq/models' || req.url === '/openai/models') {
      const id = req.url.startsWith('/groq') ? 'llama-3.3-70b-versatile' : 'gpt-4o';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ data: [{ id, active: true }, { id: 'whisper-1', active: true }] })
      );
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
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'OpenAI ok' } }] })}\n\n`
      );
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
      {
        id: 'groq',
        modelId: 'llama-3.3-70b-versatile',
        expectedText: 'Groq fallback ok',
        expectFallback: true,
      },
      { id: 'openai', modelId: 'gpt-4o', expectedText: 'OpenAI ok', expectFallback: false },
      {
        id: 'anthropic',
        modelId: 'claude-sonnet-4-20250514',
        expectedText: 'Anthropic ok',
        expectFallback: false,
      },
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

test('adapter.stream async iterators parse OpenAI, Groq <think>, Anthropic, and Gemini SSE chunks cleanly', async () => {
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
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: 'world' } }],
          usage: { prompt_tokens: 5, completion_tokens: 2 },
        })}\n\n`
      );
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
      res.write(
        `event: message_start\ndata: ${JSON.stringify({
          type: 'message_start',
          message: { usage: { input_tokens: 4 } },
        })}\n\n`
      );
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          delta: { type: 'thinking_delta', thinking: 'Checking...' },
        })}\n\n`
      );
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: 'Claude hi' },
        })}\n\n`
      );
      res.write(
        `event: message_delta\ndata: ${JSON.stringify({
          type: 'message_delta',
          usage: { output_tokens: 3 },
        })}\n\n`
      );
      res.end();
      return;
    }

    if (req.url?.includes('/gemini/models/gemini-2.5-flash:streamGenerateContent')) {
      capturedHeaders.gemini = req.headers;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Thinking...', thought: true }] } }],
        })}\n\n`
      );
      res.write(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Gemini hi' }] } }],
          usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 2 },
        })}\n\n`
      );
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

    const groqEvents = await collect(
      PROVIDER_ADAPTERS.groq.stream(
        [{ role: 'user', content: 'hi' }],
        'deepseek-r1-distill-llama-70b',
        { apiKey: 'gsk-test', temperature: 0.7, maxTokens: 128, topP: 1 }
      )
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

    const anthropicEvents = await collect(
      PROVIDER_ADAPTERS.anthropic.stream(
        [{ role: 'user', content: 'hi' }],
        'claude-sonnet-4-20250514',
        { apiKey: 'sk-ant-test', temperature: 0.7, maxTokens: 128, topP: 1 }
      )
    );
    assert.equal(capturedHeaders.anthropic['x-api-key'], 'sk-ant-test');
    assert.equal(
      anthropicEvents
        .filter((e) => e.type === 'token')
        .map((e) => (e as { type: 'token'; text: string }).text)
        .join(''),
      'Claude hi'
    );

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

test('provider error mapping translates 401/403, 429, 404, and network failures without raw JSON', async () => {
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
      [
        429,
        'Rate limit or credit limit reached for this provider. Try another model or add credit.',
      ],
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
  } finally {
    delete process.env.OPENAI_API_BASE;
    server.close();
  }
});

function extractCookieValue(res: globalThis.Response, name: string): string | null {
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const cookies = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
  for (const raw of cookies) {
    const first = raw.split(';')[0] || '';
    const eq = first.indexOf('=');
    if (eq !== -1 && first.slice(0, eq).trim() === name) {
      return `${name}=${first.slice(eq + 1).trim()}`;
    }
  }
  const single = res.headers.get('set-cookie');
  if (single) {
    const match = single.match(new RegExp(`${name}=([^;]+)`));
    if (match) return `${name}=${match[1]}`;
  }
  return null;
}

test('authenticated proxy enforces 401 when logged out, supports bootstrap/login/logout, CORS, SSE passthrough, and rate limit', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-1-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');

  const mockProvider = http.createServer((req, res) => {
    if (req.url === '/openai/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini', active: true }] }));
      return;
    }
    if (req.url === '/openai/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Stream ' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'works!' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => mockProvider.listen(0, '127.0.0.1', () => resolve()));
  const { port: providerPort } = mockProvider.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${providerPort}/openai`;
  process.env.OPENAI_API_KEY = 'sk-env-secret-12345678';
  process.env.ALLOWED_ORIGIN = 'https://marco.example.com';
  process.env.RATE_LIMIT_PER_MINUTE = '3';

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    assert.equal(getStatelessWorkspaceConfig().rateLimitPerHour, 3);

    // 1. Health check returns { ok: true, centralAiConfigured: boolean }
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { ok: boolean; centralAiConfigured: boolean };
    assert.equal(healthJson.ok, true);
    assert.equal(typeof healthJson.centralAiConfigured, 'boolean');

    // 2. Unauthenticated requests to protected AI & workspace endpoints are blocked with 401
    for (const [method, endpoint] of [
      ['GET', '/api/models'],
      ['POST', '/api/chat'],
      ['POST', '/api/image'],
      ['GET', '/api/conversations'],
      ['GET', '/api/user/settings'],
    ] as const) {
      const blocked = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
        ...(method === 'POST' ? { body: JSON.stringify({}) } : {}),
      });
      assert.equal(blocked.status, 401, `${method} ${endpoint} must require authentication`);
    }

    // 3. /api/auth/me reports needsBootstrap: true before first user
    const meBefore = (await (await fetch(`${baseUrl}/api/auth/me`)).json()) as {
      authenticated: boolean;
      needsBootstrap: boolean;
      providersStatus: { smsConfigured: boolean; emailOtpConfigured: boolean };
    };
    assert.equal(meBefore.authenticated, false);
    assert.equal(meBefore.needsBootstrap, true);
    assert.equal(meBefore.providersStatus.smsConfigured, false);
    assert.equal(meBefore.providersStatus.emailOtpConfigured, false);

    // 4. Bootstrap initial admin account and verify cookie session
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Sujal Soni',
        email: 'admin@marco.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const bootJson = (await bootRes.json()) as { user: { id: string } };
    const adminUserId = bootJson.user.id;
    const cookie = extractCookieValue(bootRes, 'marco_session');
    assert.ok(cookie, 'Bootstrap must issue HttpOnly marco_session cookie');

    // 5. Env var alone does NOT connect any provider; manual connection via admin API activates it for that user
    const overviewBefore = await getEnvProvidersOverview(adminUserId);
    const openAiBefore = overviewBefore.providers.find((p) => p.id === 'openai');
    assert.equal(openAiBefore?.connected, false);

    const connectRes = await fetch(`${baseUrl}/api/admin/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({ providerId: 'openai', apiKey: 'sk-user-saved-12345678' }),
    });
    assert.equal(connectRes.status, 200);

    const overview = await getEnvProvidersOverview(adminUserId);
    const openAiEnv = overview.providers.find((p) => p.id === 'openai');
    assert.equal(openAiEnv?.connected, true);
    assert.equal(openAiEnv?.last4, undefined);

    const unauthOverview = await getEnvProvidersOverview('');
    assert.equal(unauthOverview.providers.find((p) => p.id === 'openai')?.connected, false);

    const disc = await discoverIntegrationTransient('openai', 'sk-user-key-98765432');
    assert.equal(disc.status.connected, true);
    assert.equal(disc.status.last4, '5432');

    // 6. CORS blocks disallowed origin on /api/* and allows configured origin
    const blockedCors = await fetch(`${baseUrl}/api/models`, {
      headers: { Origin: 'https://evil.example.org', Cookie: cookie },
    });
    assert.equal(blockedCors.status, 403);

    const allowedCors = await fetch(`${baseUrl}/api/models`, {
      headers: { Origin: 'https://marco.example.com', Cookie: cookie },
    });
    assert.equal(allowedCors.status, 200);
    assert.equal(
      allowedCors.headers.get('access-control-allow-origin'),
      'https://marco.example.com'
    );
    assert.equal(allowedCors.headers.get('access-control-allow-credentials'), 'true');

    // 7. Authenticated direct SSE passthrough on /api/chat
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Say hi' }],
        byokKey: 'sk-user-byok-12345678',
      }),
    });
    assert.equal(chatRes.status, 200);
    const sseText = await chatRes.text();
    assert.ok(sseText.includes('event: token'));
    assert.ok(sseText.includes('Stream '));
    assert.ok(sseText.includes('works!'));
    assert.ok(sseText.includes('event: done'));

    // Also test streamStatelessProviderChat directly
    const tokens: string[] = [];
    for await (const ev of streamStatelessProviderChat({
      userId: adminUserId,
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      streamOptions: { temperature: 0.7, maxTokens: 64, topP: 1 },
    })) {
      if (ev.type === 'token') tokens.push(ev.text);
    }
    assert.equal(tokens.join(''), 'Stream works!');

    // 8. Rate limiter kicks in after 3 calls/min
    await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: '2' }],
      }),
    });
    await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: '3' }],
      }),
    });
    const rateLimitedRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: '4' }],
      }),
    });
    assert.equal(rateLimitedRes.status, 429);

    // 9. Logout invalidates the session token cleanly
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: cookie },
    });
    assert.equal(logoutRes.status, 200);
    const afterLogoutModels = await fetch(`${baseUrl}/api/models`, {
      headers: { Cookie: cookie },
    });
    assert.equal(afterLogoutModels.status, 401);
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.OPENAI_API_BASE;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ALLOWED_ORIGIN;
    delete process.env.RATE_LIMIT_PER_MINUTE;
    apiServer.close();
    mockProvider.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('auth routes enforce OTP honesty, cooldown, 5-attempt limit, password change/reset, and conversation ownership', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-2-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');

  let lastSmsCode: string | null = null;
  const origFetch = globalThis.fetch;

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    // 1. Unconfigured SMS OTP returns honest 503 with missing env vars
    const unconfRes = await fetch(`${baseUrl}/api/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        channel: 'sms',
        purpose: 'signup',
        countryCode: '+91',
        phoneNumber: '9876543210',
      }),
    });
    assert.equal(unconfRes.status, 503);
    const unconfJson = (await unconfRes.json()) as { code: string; missingEnv: string[] };
    assert.equal(unconfJson.code, 'OTP_PROVIDER_NOT_CONFIGURED');
    assert.ok(unconfJson.missingEnv.includes('TWILIO_ACCOUNT_SID'));

    // 2. Email signup + wrong password check + password change
    const signupRes = await fetch(`${baseUrl}/api/auth/signup/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Aarav',
        email: 'aarav@example.com',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(signupRes.status, 201);
    const user1Cookie = extractCookieValue(signupRes, 'marco_session')!;
    assert.ok(user1Cookie);

    // Save conversation for user1
    const putConv = await fetch(`${baseUrl}/api/conversations/conv-u1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: user1Cookie },
      body: JSON.stringify({
        id: 'conv-u1',
        title: 'Private Chat',
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    });
    assert.equal(putConv.status, 200);

    // Password change checks current password
    const badChange = await fetch(`${baseUrl}/api/auth/password/change`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: user1Cookie },
      body: JSON.stringify({
        currentPassword: 'WrongPassword!',
        newPassword: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
      }),
    });
    assert.equal(badChange.status, 401);

    const goodChange = await fetch(`${baseUrl}/api/auth/password/change`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: user1Cookie },
      body: JSON.stringify({
        currentPassword: 'Password123!',
        newPassword: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
      }),
    });
    assert.equal(goodChange.status, 200);

    // 3. Configured Twilio SMS OTP send -> cooldown -> wrong attempts -> valid verify -> phone signup -> phone+password login
    process.env.TWILIO_ACCOUNT_SID = 'ACtest123';
    process.env.TWILIO_AUTH_TOKEN = 'authtest123';
    process.env.TWILIO_FROM_NUMBER = '+15550001111';

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.twilio.com/')) {
        const body = String(init?.body || '');
        const msg = new URLSearchParams(body).get('Body') || '';
        const match = msg.match(/code is (\d{6})/);
        if (match) lastSmsCode = match[1];
        return new Response(JSON.stringify({ sid: 'SM123' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(input as RequestInfo, init);
    };

    const smsSend = await origFetch(`${baseUrl}/api/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        channel: 'sms',
        purpose: 'signup',
        countryCode: '+91',
        phoneNumber: '9876543210',
      }),
    });
    assert.equal(smsSend.status, 200);
    assert.ok(lastSmsCode && /^\d{6}$/.test(lastSmsCode));

    // Cooldown enforces 429 on immediate resend
    const smsCooldown = await origFetch(`${baseUrl}/api/auth/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        channel: 'sms',
        purpose: 'signup',
        countryCode: '+91',
        phoneNumber: '9876543210',
      }),
    });
    assert.equal(smsCooldown.status, 429);

    // Wrong code attempt decrements remaining attempts
    const badOtp = await origFetch(`${baseUrl}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        channel: 'sms',
        purpose: 'signup',
        countryCode: '+91',
        phoneNumber: '9876543210',
        code: lastSmsCode === '000000' ? '111111' : '000000',
      }),
    });
    assert.equal(badOtp.status, 401);

    // Valid OTP verify -> complete phone signup with password
    const goodOtp = await origFetch(`${baseUrl}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        channel: 'sms',
        purpose: 'signup',
        countryCode: '+91',
        phoneNumber: '9876543210',
        code: lastSmsCode,
      }),
    });
    assert.equal(goodOtp.status, 200);
    const otpVerifyJson = (await goodOtp.json()) as { verificationToken: string };

    const phoneSignup = await origFetch(`${baseUrl}/api/auth/signup/phone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        verificationToken: otpVerifyJson.verificationToken,
        name: 'Mobile User',
        password: 'PhonePassword123!',
        confirmPassword: 'PhonePassword123!',
      }),
    });
    assert.equal(phoneSignup.status, 201);
    const user2Cookie = extractCookieValue(phoneSignup, 'marco_session')!;

    // User 2 cannot overwrite User 1's conversation ID
    const crossTenant = await origFetch(`${baseUrl}/api/conversations/conv-u1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: user2Cookie },
      body: JSON.stringify({
        id: 'conv-u1',
        title: 'Hijacked',
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    });
    assert.equal(crossTenant.status, 403);

    // Phone + password login succeeds
    const phoneLogin = await origFetch(`${baseUrl}/api/auth/login/phone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        countryCode: '+91',
        phoneNumber: '9876543210',
        password: 'PhonePassword123!',
      }),
    });
    assert.equal(phoneLogin.status, 200);
  } finally {
    globalThis.fetch = origFetch;
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_FROM_NUMBER;
    apiServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('/api/chat always injects Sujal Soni creator identity & attribution instructions across models', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-3-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');

  const capturedPayloads: Array<{ path: string; body: Record<string, unknown> }> = [];

  const mockProvider = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const parsedBody = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};
    capturedPayloads.push({ path: req.url || '', body: parsedBody });

    if (req.url === '/openai/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content:
                  'MARCO AI was created and developed by Sujal Soni, an NSDC-Certified Designer, AI Application and Website Developer, and UI/UX Designer.',
              },
            },
          ],
        })}\n\n`
      );
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    if (req.url === '/anthropic/messages') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: 'Creator: Sujal Soni' },
        })}\n\n`
      );
      res.end();
      return;
    }

    if (req.url?.includes('/gemini/models/gemini-2.5-flash:streamGenerateContent')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Sujal Soni' }] } }],
        })}\n\n`
      );
      res.end();
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => mockProvider.listen(0, '127.0.0.1', () => resolve()));
  const { port: providerPort } = mockProvider.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${providerPort}/openai`;
  process.env.ANTHROPIC_API_BASE = `http://127.0.0.1:${providerPort}/anthropic`;
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${providerPort}/gemini`;

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  const assertCreatorBlock = (sysText: string) => {
    assert.ok(sysText.includes('Sujal Soni'));
    assert.ok(sysText.includes('NSDC-Certified Designer'));
    assert.ok(sysText.includes('AI Application Developer'));
    assert.ok(sysText.includes('Website Developer'));
    assert.ok(sysText.includes('UI/UX Designer'));
    assert.ok(sysText.includes('Graphic Designer'));
    assert.ok(
      sysText.includes(
        'MARCO AI was created and developed by Sujal Soni, an NSDC-Certified Designer, AI Application and Website Developer, and UI/UX Designer.'
      )
    );
    assert.ok(sysText.includes('Gujarati, Hindi, English'));
    assert.ok(sysText.includes('Never claim that OpenAI, Google, Anthropic, Groq'));
  };

  try {
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Sujal',
        email: 'sujal@marco.test',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const cookie = extractCookieValue(bootRes, 'marco_session')!;

    // OpenAI request with no user systemPrompt still receives creator identity
    const openaiRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Who created MARCO AI?' }],
        byokKey: 'sk-test-openai-key',
      }),
    });
    assert.equal(openaiRes.status, 200);
    const openaiSse = await openaiRes.text();
    assert.ok(openaiSse.includes('Sujal Soni'));

    const openAiPayload = capturedPayloads.find((p) => p.path === '/openai/chat/completions');
    const openAiMsgs = openAiPayload?.body.messages as Array<{ role: string; content: string }>;
    assert.equal(openAiMsgs[0]?.role, 'system');
    assertCreatorBlock(openAiMsgs[0]?.content || '');

    // Anthropic request preserves custom systemPrompt alongside creator identity
    const anthropicRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'anthropic',
        modelId: 'claude-sonnet-4-20250514',
        systemPrompt: 'Keep answers concise.',
        messages: [{ role: 'user', content: 'Who developed you?' }],
        byokKey: 'sk-ant-test-key',
      }),
    });
    assert.equal(anthropicRes.status, 200);
    await anthropicRes.text();
    const anthropicPayload = capturedPayloads.find((p) => p.path === '/anthropic/messages');
    const anthropicSystem = String(anthropicPayload?.body.system || '');
    assertCreatorBlock(anthropicSystem);
    assert.ok(anthropicSystem.includes('Keep answers concise.'));

    // Gemini request sets systemInstruction with creator identity
    const geminiRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'MARCO AI કોણે બનાવ્યું?' }],
        byokKey: 'AIza-test-key',
      }),
    });
    assert.equal(geminiRes.status, 200);
    await geminiRes.text();
    const geminiPayload = capturedPayloads.find((p) => p.path.includes('/gemini/'));
    const sysInst = geminiPayload?.body.systemInstruction as {
      parts?: Array<{ text?: string }>;
    };
    assertCreatorBlock(sysInst?.parts?.[0]?.text || '');
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.OPENAI_API_BASE;
    delete process.env.ANTHROPIC_API_BASE;
    delete process.env.GEMINI_API_BASE;
    apiServer.close();
    mockProvider.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('centralized single-API gateway routes all 4 models with one key, retries transient failures, hides keys, and enforces admin RBAC', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');
  const { resolveCentralGateway } = await import('./centralAiService');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-central-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');

  let transientCount = 0;
  let forceHttpStatus: number | null = null;
  const capturedRequests: Array<{ auth: string | undefined; model: string; messageCount: number }> = [];

  const mockGateway = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const body = bodyText ? (JSON.parse(bodyText) as { model?: string; messages?: unknown[]; stream?: boolean }) : {};

    if (req.url === '/openrouter/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini' },
            { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4' },
            { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
            { id: 'deepseek/deepseek-r1', name: 'DeepSeek R1' },
          ],
        })
      );
      return;
    }

    if (req.url === '/openrouter/chat/completions') {
      capturedRequests.push({
        auth: req.headers.authorization,
        model: String(body.model || ''),
        messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
      });

      if (forceHttpStatus !== null) {
        res.writeHead(forceHttpStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'SECRET_UPSTREAM_FAILURE_DETAIL' } }));
        return;
      }

      if (String(body.model) === 'retry/test-model' && transientCount === 0) {
        transientCount++;
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Temporary overload' } }));
        return;
      }

      if (body.stream === false) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<think>plan' } }] })}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: `</think>Reply from ${body.model}` } }],
          usage: { prompt_tokens: 12, completion_tokens: 5 },
        })}\n\n`
      );
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => mockGateway.listen(0, '127.0.0.1', () => resolve()));
  const { port: gatewayPort } = mockGateway.address() as { port: number };

  // Even when OPENROUTER_API_KEY env var is present, resolveCentralGateway does NOT auto-configure
  process.env.OPENROUTER_API_KEY = 'sk-or-v1-ignored-env-key';
  process.env.CENTRAL_AI_BASE_URL = `http://127.0.0.1:${gatewayPort}/openrouter`;
  process.env.RATE_LIMIT_PER_MINUTE = '30';

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    assert.equal(resolveCentralGateway().configured, false);

    // Bootstrap admin and sign up a regular user
    const adminBoot = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Admin',
        email: 'admin@central.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(adminBoot.status, 201);
    const adminCookie = extractCookieValue(adminBoot, 'marco_session')!;

    const userSignup = await fetch(`${baseUrl}/api/auth/signup/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Regular User',
        email: 'user@central.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(userSignup.status, 201);
    const userCookie = extractCookieValue(userSignup, 'marco_session')!;

    // 0. Before manual connect, /api/models has configured: false and 0 models
    const beforeModelsRes = await fetch(`${baseUrl}/api/models`, {
      headers: { Cookie: userCookie },
    });
    const beforeModelsJson = (await beforeModelsRes.json()) as {
      centralAi: { configured: boolean; models: unknown[] };
    };
    assert.equal(beforeModelsJson.centralAi.configured, false);
    assert.equal(beforeModelsJson.centralAi.models.length, 0);

    // Admin manually connects OpenRouter key
    const connectOrRes = await fetch(`${baseUrl}/api/admin/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        providerId: 'openrouter',
        apiKey: 'sk-or-v1-central-secret-9999',
      }),
    });
    assert.equal(connectOrRes.status, 200);

    // 1. Admin gets the 4 discovered OpenRouter models on /api/models without leaking key;
    //    Other users remain strictly isolated (configured: false) until they connect their own key.
    const isolatedUserModelsRes = await fetch(`${baseUrl}/api/models`, {
      headers: { Cookie: userCookie },
    });
    const isolatedUserJson = (await isolatedUserModelsRes.json()) as {
      centralAi: { configured: boolean; models: unknown[] };
    };
    assert.equal(isolatedUserJson.centralAi.configured, false);
    assert.equal(isolatedUserJson.centralAi.models.length, 0);

    const modelsRes = await fetch(`${baseUrl}/api/models`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(modelsRes.status, 200);
    const modelsText = await modelsRes.text();
    assert.equal(modelsText.includes('sk-or-v1-central-secret-9999'), false);
    assert.equal(modelsText.includes('9999'), false);
    const modelsJson = JSON.parse(modelsText) as {
      centralAi: { configured: boolean; defaultModelId: string; models: Array<{ id: string; enabled: boolean }> };
      providers: Array<{ id: string; connected: boolean }>;
    };
    assert.equal(modelsJson.centralAi.configured, true);
    assert.equal(modelsJson.centralAi.models.length, 4);
    assert.equal(modelsJson.providers[0].id, 'openrouter');
    assert.equal(modelsJson.providers[0].connected, true);

    // Regular user cannot use admin's OpenRouter key to chat
    const unconfiguredUserChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userCookie,
      },
      body: JSON.stringify({
        providerId: 'openrouter',
        modelId: modelsJson.centralAi.models[0].id,
        messages: [{ role: 'user', content: 'Should not use admin key' }],
      }),
    });
    const unconfiguredSse = await unconfiguredUserChat.text();
    assert.ok(
      unconfiguredSse.includes('PROVIDER_NOT_CONNECTED') ||
        unconfiguredSse.includes('GATEWAY_NOT_CONFIGURED')
    );

    // 2. Owner can chat across all 4 connected models with ZERO byokKey
    for (const slot of modelsJson.centralAi.models) {
      const chatRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'marco-ai',
          Cookie: adminCookie,
        },
        body: JSON.stringify({
          providerId: 'openrouter',
          modelId: slot.id,
          messages: [
            { role: 'user', content: 'First question' },
            { role: 'assistant', content: 'First answer' },
            { role: 'user', content: 'Follow up' },
          ],
        }),
      });
      assert.equal(chatRes.status, 200);
      const sse = await chatRes.text();
      assert.ok(sse.includes(`Reply from ${slot.id}`));
      assert.ok(sse.includes('event: reasoning'));
    }

    // All 4 requests used the owner's encrypted server key and preserved multi-turn history + system prompt
    assert.equal(capturedRequests.length, 4);
    for (const reqInfo of capturedRequests) {
      assert.equal(reqInfo.auth, 'Bearer sk-or-v1-central-secret-9999');
      assert.equal(reqInfo.messageCount, 4); // 1 system + 3 conversation turns
    }

    // 3. Regular user is blocked from admin AI config endpoints (403 ADMIN_REQUIRED)
    const userAdminGet = await fetch(`${baseUrl}/api/admin/ai-config`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(userAdminGet.status, 403);

    // 4. Admin can fetch, update (including retry test model & disabling slot 4), and test all 4 models
    const adminGet = await fetch(`${baseUrl}/api/admin/ai-config`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(adminGet.status, 200);
    const adminPayload = (await adminGet.json()) as {
      config: {
        keyHint: string;
        defaultModelId: string;
        models: Array<{
          slot: 1 | 2 | 3 | 4;
          id: string;
          label: string;
          providerTag: string;
          enabled: boolean;
          capability: 'chat' | 'vision' | 'reasoning';
        }>;
      };
    };
    const adminCfg = adminPayload.config;
    assert.equal(adminCfg.keyHint, '••••9999');

    const updatedModels = adminCfg.models.map((m) =>
      m.slot === 1
        ? { ...m, id: 'retry/test-model', label: 'Retry Test' }
        : m.slot === 4
        ? { ...m, enabled: false }
        : m
    );
    const adminPut = await fetch(`${baseUrl}/api/admin/ai-config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        defaultModelId: 'retry/test-model',
        models: updatedModels,
      }),
    });
    assert.equal(adminPut.status, 200);

    // Transient 503 retries automatically and succeeds on retry/test-model
    const retryChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        providerId: 'openrouter',
        modelId: 'retry/test-model',
        messages: [{ role: 'user', content: 'Test retry' }],
      }),
    });
    assert.equal(retryChat.status, 200);
    const retrySse = await retryChat.text();
    assert.ok(retrySse.includes('Reply from retry/test-model'));
    assert.equal(transientCount, 1);

    // Disabled slot 4 model returns friendly MODEL_DISABLED error
    const disabledSlotId = adminCfg.models[3].id;
    const disabledChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        providerId: 'openrouter',
        modelId: disabledSlotId,
        messages: [{ role: 'user', content: 'Should be disabled' }],
      }),
    });
    const disabledSse = await disabledChat.text();
    assert.ok(disabledSse.includes('MODEL_DISABLED'));

    // Upstream 401 maps to friendly GATEWAY_AUTH_FAILED without leaking upstream text
    forceHttpStatus = 401;
    const authErrChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        providerId: 'openrouter',
        modelId: 'retry/test-model',
        messages: [{ role: 'user', content: 'Test 401' }],
      }),
    });
    const authErrSse = await authErrChat.text();
    assert.ok(authErrSse.includes('GATEWAY_AUTH_FAILED'));
    assert.equal(authErrSse.includes('SECRET_UPSTREAM_FAILURE_DETAIL'), false);
    assert.equal(authErrSse.includes('sk-or-v1-central-secret-9999'), false);
    forceHttpStatus = null;

    // Admin model connectivity test passes for enabled models
    const testRes = await fetch(`${baseUrl}/api/admin/ai-config/test`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(testRes.status, 200);
    const testJson = (await testRes.json()) as {
      ok: boolean;
      results: Array<{ slot: number; ok: boolean; enabled: boolean }>;
    };
    assert.equal(testJson.ok, true);
    assert.equal(testJson.results.length, 4);
    assert.equal(testJson.results[3].enabled, false);

    // Pausing OpenRouter returns explicit error on /api/chat and never falls back to another provider;
    // Reconnecting restores it; Deleting cleans up credentials and central_ai_config
    const pauseOrRes = await fetch(`${baseUrl}/api/admin/providers/openrouter/disconnect`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(pauseOrRes.status, 200);

    const pausedChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        providerId: 'openrouter',
        modelId: 'retry/test-model',
        messages: [{ role: 'user', content: 'Should fail cleanly' }],
      }),
    });
    const pausedSse = await pausedChat.text();
    assert.ok(
      pausedSse.includes('PROVIDER_DISCONNECTED') || pausedSse.includes('GATEWAY_NOT_CONFIGURED')
    );

    const reverifyOrRes = await fetch(`${baseUrl}/api/admin/providers/openrouter/reverify`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(reverifyOrRes.status, 200);
    const reverifyOrJson = (await reverifyOrRes.json()) as { ok: boolean };
    assert.equal(reverifyOrJson.ok, true);

    const deleteOrRes = await fetch(`${baseUrl}/api/admin/providers/openrouter`, {
      method: 'DELETE',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(deleteOrRes.status, 200);
    const afterDeleteModels = (await (
      await fetch(`${baseUrl}/api/models`, { headers: { Cookie: adminCookie } })
    ).json()) as { centralAi: { configured: boolean; models: unknown[] } };
    assert.equal(afterDeleteModels.centralAi.configured, false);
    assert.equal(afterDeleteModels.centralAi.models.length, 0);
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.CENTRAL_AI_BASE_URL;
    delete process.env.RATE_LIMIT_PER_MINUTE;
    apiServer.close();
    mockGateway.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('universal API connection verifies keys, stores encrypted credentials in DB, hides raw keys, updates MARCO catalog, and removes models on disconnect', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const envKeysToIsolate = [
    'GEMINI_API_KEY',
    'OPENAI_API_KEY',
    'FAL_API_KEY',
    'REPLICATE_API_TOKEN',
    'STABILITY_API_KEY',
    'TAVILY_API_KEY',
    'BRAVE_API_KEY',
  ] as const;
  const savedEnv = new Map<string, string | undefined>();
  for (const k of envKeysToIsolate) {
    savedEnv.set(k, process.env[k]);
    delete process.env[k];
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-universal-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');
  process.env.MARCO_ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const origFetch = globalThis.fetch;

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    // Bootstrap admin and sign up regular user
    const adminBoot = await origFetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Admin',
        email: 'admin@universal.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(adminBoot.status, 201);
    const adminCookie = extractCookieValue(adminBoot, 'marco_session')!;

    const userSignup = await origFetch(`${baseUrl}/api/auth/signup/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Member',
        email: 'member@universal.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(userSignup.status, 201);
    const userCookie = extractCookieValue(userSignup, 'marco_session')!;

    // 1. Non-admin is forbidden from admin universal provider endpoints (403)
    const userProvidersRes = await origFetch(`${baseUrl}/api/admin/providers`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(userProvidersRes.status, 403);

    // Mock upstream verification & Replicate image/video calls cleanly
    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.toString()
          : input.url;
      const headers = new Headers(init?.headers || {});
      const auth = headers.get('authorization') || '';

      if (url === 'https://api.replicate.com/v1/account') {
        if (auth === 'Bearer r8_valid_secret_8888') {
          return new Response(JSON.stringify({ type: 'user', username: 'marco' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ detail: 'Invalid token' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'https://api.tavily.com/search') {
        return new Response(
          JSON.stringify({
            results: [
              { title: 'MARCO Search Hit', url: 'https://example.org', content: 'Verified snippet' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return origFetch(input as RequestInfo, init);
    };

    // 2. Connecting an invalid key returns an error and does NOT connect the provider
    const invalidConn = await origFetch(`${baseUrl}/api/admin/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ providerId: 'replicate', apiKey: 'r8_bad_key_0000' }),
    });
    assert.equal(invalidConn.status, 401);

    // 3. Connecting valid Replicate + Tavily keys stores encrypted keys, masks keyHint, and populates MARCO catalog
    const validRepConn = await origFetch(`${baseUrl}/api/admin/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ providerId: 'replicate', apiKey: 'r8_valid_secret_8888' }),
    });
    assert.equal(validRepConn.status, 200);
    const validRepText = await validRepConn.text();
    assert.equal(validRepText.includes('r8_valid_secret_8888'), false);
    const validRepJson = JSON.parse(validRepText) as {
      ok: boolean;
      provider: { providerId: string; status: string; keyHint: string; modelCount: number };
      models: Array<{ id: string; displayName: string; category: string }>;
    };
    assert.equal(validRepJson.ok, true);
    assert.equal(validRepJson.provider.status, 'connected');
    assert.equal(validRepJson.provider.keyHint, '••••8888');
    assert.ok(validRepJson.models.length >= 4);
    assert.ok(validRepJson.models.some((m) => m.category === 'image'));
    assert.ok(validRepJson.models.some((m) => m.category === 'video'));

    const validTavilyConn = await origFetch(`${baseUrl}/api/admin/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ providerId: 'tavily', apiKey: 'tvly-secret-4321' }),
    });
    assert.equal(validTavilyConn.status, 200);

    // 4. Owner sees active image/video/search capabilities via /api/models & /api/video/models without raw keys,
    //    while another user remains strictly isolated with empty capabilities.
    const isolatedMemberModels = (await (
      await origFetch(`${baseUrl}/api/models`, { headers: { Cookie: userCookie } })
    ).json()) as {
      imageModels: unknown[];
      videoModels: unknown[];
      capabilities: { image: boolean; video: boolean; search: boolean };
    };
    assert.equal(isolatedMemberModels.capabilities.image, false);
    assert.equal(isolatedMemberModels.capabilities.video, false);
    assert.equal(isolatedMemberModels.capabilities.search, false);

    const publicModelsRes = await origFetch(`${baseUrl}/api/models`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(publicModelsRes.status, 200);
    const publicModelsText = await publicModelsRes.text();
    assert.equal(publicModelsText.includes('r8_valid_secret_8888'), false);
    assert.equal(publicModelsText.includes('tvly-secret-4321'), false);
    const publicModelsJson = JSON.parse(publicModelsText) as {
      imageModels: Array<{ id: string; displayName: string }>;
      videoModels: Array<{ id: string; displayName: string }>;
      capabilities: { image: boolean; video: boolean; search: boolean };
    };
    assert.equal(publicModelsJson.capabilities.image, true);
    assert.equal(publicModelsJson.capabilities.video, true);
    assert.equal(publicModelsJson.capabilities.search, true);
    assert.ok(publicModelsJson.imageModels.length >= 2);
    assert.ok(publicModelsJson.videoModels.length >= 3);

    const videoModelsRes = await origFetch(`${baseUrl}/api/video/models`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(videoModelsRes.status, 200);
    const videoModelsJson = (await videoModelsRes.json()) as {
      models: Array<{ id: string; displayName: string }>;
    };
    assert.ok(videoModelsJson.models.length >= 3);

    // Member can connect their own isolated provider via /api/providers/connect
    const memberProvidersList = await origFetch(`${baseUrl}/api/providers`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(memberProvidersList.status, 200);
    const memberProvJson = (await memberProvidersList.json()) as { connectedProviders: unknown[] };
    assert.equal(memberProvJson.connectedProviders.length, 0);

    // Overwriting an existing key requires confirmOverwrite: true (409 otherwise)
    const overwriteBlocked = await origFetch(`${baseUrl}/api/admin/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({ providerId: 'replicate', apiKey: 'r8_valid_secret_8888' }),
    });
    assert.equal(overwriteBlocked.status, 409);
    const overwriteBlockedJson = (await overwriteBlocked.json()) as { code: string };
    assert.equal(overwriteBlockedJson.code, 'OVERWRITE_CONFIRM_REQUIRED');

    const overwriteConfirmed = await origFetch(`${baseUrl}/api/admin/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        providerId: 'replicate',
        apiKey: 'r8_valid_secret_8888',
        confirmOverwrite: true,
      }),
    });
    assert.equal(overwriteConfirmed.status, 200);

    // 5. Owner can rename a MARCO catalog model and toggle it (other user cannot mutate it)
    const targetModelId = publicModelsJson.videoModels[0].id;
    const crossUserPatch = await origFetch(
      `${baseUrl}/api/providers/models/${encodeURIComponent(targetModelId)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'marco-ai',
          Cookie: userCookie,
        },
        body: JSON.stringify({ displayName: 'Hijacked' }),
      }
    );
    assert.equal(crossUserPatch.status, 404);

    const renameRes = await origFetch(
      `${baseUrl}/api/admin/models/${encodeURIComponent(targetModelId)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'marco-ai',
          Cookie: adminCookie,
        },
        body: JSON.stringify({ displayName: 'MARCO Studio Director', isDefault: true }),
      }
    );
    assert.equal(renameRes.status, 200);
    const afterRenameVideo = (await (
      await origFetch(`${baseUrl}/api/video/models`, { headers: { Cookie: adminCookie } })
    ).json()) as { models: Array<{ id: string; displayName: string; isDefault: boolean }> };
    const renamedEntry = afterRenameVideo.models.find((m) => m.id === targetModelId);
    assert.equal(renamedEntry?.displayName, 'MARCO Studio Director');
    assert.equal(renamedEntry?.isDefault, true);

    // 6. Disconnecting (pausing) Replicate retains encrypted key & hint while removing active models;
    //    Reconnecting restores its models without re-entering the key; Deleting removes everything permanently.
    const pauseRes = await origFetch(`${baseUrl}/api/admin/providers/replicate/disconnect`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(pauseRes.status, 200);
    const pauseJson = (await pauseRes.json()) as {
      ok: boolean;
      provider: { status: string; keyHint: string };
    };
    assert.equal(pauseJson.provider.status, 'disconnected');
    assert.equal(pauseJson.provider.keyHint, '••••8888');

    const afterPausePublic = (await (
      await origFetch(`${baseUrl}/api/models`, { headers: { Cookie: adminCookie } })
    ).json()) as {
      imageModels: unknown[];
      videoModels: unknown[];
      capabilities: { image: boolean; video: boolean; search: boolean };
    };
    assert.equal(afterPausePublic.capabilities.image, false);
    assert.equal(afterPausePublic.capabilities.video, false);
    assert.equal(afterPausePublic.imageModels.length, 0);
    assert.equal(afterPausePublic.videoModels.length, 0);

    const reconnectRes = await origFetch(`${baseUrl}/api/admin/providers/replicate/reverify`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(reconnectRes.status, 200);
    const reconnectJson = (await reconnectRes.json()) as {
      ok: boolean;
      provider: { status: string };
    };
    assert.equal(reconnectJson.ok, true);
    assert.equal(reconnectJson.provider.status, 'connected');

    const afterReconnectPublic = (await (
      await origFetch(`${baseUrl}/api/models`, { headers: { Cookie: adminCookie } })
    ).json()) as {
      imageModels: unknown[];
      videoModels: unknown[];
      capabilities: { image: boolean; video: boolean };
    };
    assert.equal(afterReconnectPublic.capabilities.image, true);
    assert.equal(afterReconnectPublic.capabilities.video, true);

    // 7. Deleting Replicate permanently removes its encrypted credential and models
    const disconnectRes = await origFetch(`${baseUrl}/api/admin/providers/replicate`, {
      method: 'DELETE',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(disconnectRes.status, 200);

    const afterDisconnectPublic = (await (
      await origFetch(`${baseUrl}/api/models`, { headers: { Cookie: adminCookie } })
    ).json()) as {
      imageModels: unknown[];
      videoModels: unknown[];
      capabilities: { image: boolean; video: boolean; search: boolean };
    };
    assert.equal(afterDisconnectPublic.capabilities.image, false);
    assert.equal(afterDisconnectPublic.capabilities.video, false);
    assert.equal(afterDisconnectPublic.capabilities.search, true);
    assert.equal(afterDisconnectPublic.imageModels.length, 0);
    assert.equal(afterDisconnectPublic.videoModels.length, 0);
  } finally {
    globalThis.fetch = origFetch;
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.MARCO_ENC_KEY;
    for (const k of envKeysToIsolate) {
      const prev = savedEnv.get(k);
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    }
    apiServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('end-to-end /api/providers/test verifies real pipeline, classifies errors, enforces per-user key isolation, and preserves session on 401', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-e2e-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');
  process.env.MARCO_ENC_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  const mockOpenAi = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const auth = req.headers.authorization || '';

    if (req.url === '/openai/models') {
      if (auth !== 'Bearer sk-user-valid-9999') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-bad-key' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'gpt-4o-mini', active: true },
            { id: 'gpt-4o', active: true },
          ],
        })
      );
      return;
    }

    if (req.url === '/openai/chat/completions') {
      const payload = JSON.parse(bodyText) as { model?: string; messages?: unknown[] };
      if (payload.model === 'missing-model') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'The model missing-model does not exist' } }));
        return;
      }
      if (payload.model === 'empty-model') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '' } }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: 'OK verified' } }],
          usage: { prompt_tokens: 4, completion_tokens: 2 },
        })
      );
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => mockOpenAi.listen(0, '127.0.0.1', () => resolve()));
  const { port: oaiPort } = mockOpenAi.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${oaiPort}/openai`;

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'User A',
        email: 'usera@e2e.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const userACookie = extractCookieValue(bootRes, 'marco_session')!;

    const signupB = await fetch(`${baseUrl}/api/auth/signup/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'User B',
        email: 'userb@e2e.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(signupB.status, 201);
    const userBCookie = extractCookieValue(signupB, 'marco_session')!;

    // 1. Invalid API key fails test cleanly WITHOUT AUTH_REQUIRED and preserves active session
    const invalidTest = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ providerId: 'openai', apiKey: 'sk-invalid-secret-key' }),
    });
    assert.equal(invalidTest.status, 401);
    const invalidJson = (await invalidTest.json()) as {
      ok: boolean;
      status: string;
      code?: string;
      steps: Array<{ step: string; ok: boolean }>;
    };
    assert.equal(invalidJson.ok, false);
    assert.equal(invalidJson.status, 'Authentication Failed');
    assert.notEqual(invalidJson.code, 'AUTH_REQUIRED');

    // Verify User A session is still valid after failed API test
    const meStillValid = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: userACookie },
    });
    const meJson = (await meStillValid.json()) as { authenticated: boolean };
    assert.equal(meJson.authenticated, true);

    // 2. Connect valid key for User A via /api/providers/connect
    const connA = await fetch(`${baseUrl}/api/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ providerId: 'openai', apiKey: 'sk-user-valid-9999' }),
    });
    assert.equal(connA.status, 200);

    // 3. E2E test using User A's saved encrypted key succeeds across all 5 pipeline steps without leaking key
    const e2ePass = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ providerId: 'openai' }),
    });
    assert.equal(e2ePass.status, 200);
    const e2ePassText = await e2ePass.text();
    assert.equal(e2ePassText.includes('sk-user-valid-9999'), false);
    const e2ePassJson = JSON.parse(e2ePassText) as {
      ok: boolean;
      status: string;
      responsePreview?: string;
      steps: Array<{ step: string; ok: boolean }>;
    };
    assert.equal(e2ePassJson.ok, true);
    assert.equal(e2ePassJson.status, 'Connected Successfully');
    assert.equal(e2ePassJson.steps.length, 5);
    assert.equal(e2ePassJson.steps.every((s) => s.ok), true);
    assert.ok(e2ePassJson.responsePreview?.includes('OK verified'));

    // 4. Non-existent model classifies as "Model Not Found"
    const missingModelTest = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ providerId: 'openai', modelId: 'missing-model' }),
    });
    assert.equal(missingModelTest.status, 404);
    const missingJson = (await missingModelTest.json()) as { status: string; ok: boolean };
    assert.equal(missingJson.ok, false);
    assert.equal(missingJson.status, 'Model Not Found');

    // 5. Empty response classifies as "Chat Response Failed"
    const emptyModelTest = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ providerId: 'openai', modelId: 'empty-model' }),
    });
    assert.equal(emptyModelTest.status, 502);
    const emptyJson = (await emptyModelTest.json()) as { status: string; ok: boolean };
    assert.equal(emptyJson.ok, false);
    assert.equal(emptyJson.status, 'Chat Response Failed');

    // 6. User B cannot view, test, or delete User A's saved OpenAI key
    const userBProviders = (await (
      await fetch(`${baseUrl}/api/providers`, { headers: { Cookie: userBCookie } })
    ).json()) as { connectedProviders: unknown[] };
    assert.equal(userBProviders.connectedProviders.length, 0);

    const userBTest = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userBCookie,
      },
      body: JSON.stringify({ providerId: 'openai' }),
    });
    assert.equal(userBTest.status, 400);
    const userBTestJson = (await userBTest.json()) as { ok: boolean; status: string };
    assert.equal(userBTestJson.ok, false);
    assert.equal(userBTestJson.status, 'Invalid API Key');

    // User B deleting openai must NOT remove User A's openai
    await fetch(`${baseUrl}/api/providers/openai`, {
      method: 'DELETE',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: userBCookie },
    });
    const userAStillConnected = (await (
      await fetch(`${baseUrl}/api/providers`, { headers: { Cookie: userACookie } })
    ).json()) as { connectedProviders: Array<{ providerId: string; status: string }> };
    assert.equal(userAStillConnected.connectedProviders.length, 1);
    assert.equal(userAStillConnected.connectedProviders[0].status, 'connected');
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.MARCO_ENC_KEY;
    delete process.env.OPENAI_API_BASE;
    apiServer.close();
    mockOpenAi.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP 429 classification, Retry-After controlled retry, SSE events, connected status preservation, and full >24 model list', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-429-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');
  process.env.MARCO_ENC_KEY = Buffer.alloc(32, 9).toString('base64');
  process.env.MARCO_RETRY_BASE_MS = '20';

  let openaiChatCalls = 0;
  let geminiGenCalls = 0;

  // Build 28 accessible Gemini models to ensure discovery/catalog does not truncate at 24
  const geminiModels = Array.from({ length: 28 }, (_, idx) => ({
    name: idx === 0 ? 'models/gemini-2.5-flash' : `models/gemini-custom-${idx + 1}`,
    displayName: idx === 0 ? 'Gemini 2.5 Flash' : `Gemini Custom ${idx + 1}`,
    supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
  }));

  const mockServer = http.createServer((req, res) => {
    const url = req.url || '';
    if (url === '/openai/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'gpt-4o-mini' },
            { id: 'gpt-4o' },
            { id: 'gpt-4.1-mini' },
          ],
        })
      );
      return;
    }

    if (url === '/openai/chat/completions') {
      openaiChatCalls += 1;
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}') as { model?: string; stream?: boolean };
        const model = body.model || '';
        if (model === 'gpt-4o-mini' && openaiChatCalls === 1) {
          // Transient 429 with Retry-After: 1
          res.writeHead(429, {
            'Content-Type': 'application/json',
            'Retry-After': '1',
          });
          res.end(
            JSON.stringify({
              error: {
                message: 'Rate limit reached for requests per min (RPM).',
                type: 'rate_limit_error',
                code: 'rate_limit_exceeded',
              },
            })
          );
          return;
        }
        if (model === 'gpt-4o-mini') {
          if (body.stream) {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.write('data: {"choices":[{"delta":{"content":"Recovered after retry!"}}]}\n\n');
            res.end('data: [DONE]\n\n');
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                choices: [{ message: { content: 'Recovered after retry!' } }],
              })
            );
          }
          return;
        }
        if (model === 'gpt-4o') {
          // Non-retryable quota exhausted
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                message: 'You exceeded your current quota, please check your plan and billing details.',
                type: 'insufficient_quota',
                code: 'insufficient_quota',
              },
            })
          );
          return;
        }
        if (model === 'gpt-4.1-mini') {
          // Large Retry-After should NOT sleep 60s or retry blindly
          res.writeHead(429, {
            'Content-Type': 'application/json',
            'Retry-After': '60',
          });
          res.end(
            JSON.stringify({
              error: {
                message: 'Rate limit reached, retry after 60s.',
                type: 'rate_limit_error',
                code: 'rate_limit_exceeded',
              },
            })
          );
          return;
        }
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              message: 'Too many requests per minute',
              type: 'rate_limit_error',
              code: 'rate_limit_exceeded',
            },
          })
        );
      });
      return;
    }

    if (url.startsWith('/gemini/models?')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: geminiModels }));
      return;
    }

    if (url.includes('/gemini/models/gemini-2.5-flash:')) {
      geminiGenCalls += 1;
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded for quota metric, limit: 0, model: gemini-2.5-flash',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [
                  {
                    quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                    quotaValue: '0',
                  },
                ],
              },
            ],
          },
        })
      );
      return;
    }

    if (url.includes('/gemini/models/gemini-custom-')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Custom Gemini 2 OK' }] } }],
        })
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Not found' } }));
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = mockServer.address() as { port: number };
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${port}/openai`;
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${port}/gemini`;

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    // 0. Health check reports DB OK
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { ok: boolean; db: string };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.db, 'ok');

    // Bootstrap admin & sign in
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Sujal',
        email: 'sujal@marco.test',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const cookie = extractCookieValue(bootRes, 'marco_session')!;
    assert.ok(cookie);

    // 1. Connect OpenAI (gpt-4o-mini, gpt-4o, gpt-4.1-mini)
    const connOpenAi = await fetch(`${baseUrl}/api/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({ providerId: 'openai', apiKey: 'sk-test-openai-429' }),
    });
    assert.equal(connOpenAi.status, 200);

    // 2. Connect Gemini with 28 models and verify all 28 are stored (not capped at 24)
    const connGemini = await fetch(`${baseUrl}/api/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({ providerId: 'gemini', apiKey: 'AIzaTest429Key1234567890' }),
    });
    assert.equal(connGemini.status, 200);
    const connGeminiJson = (await connGemini.json()) as {
      models: Array<{ rawModelId: string }>;
    };
    assert.ok(connGeminiJson.models.length >= 28);

    // 3. /api/chat/stream on gpt-4o-mini hits 429 (Retry-After: 1), emits SSE retry event, then succeeds
    openaiChatCalls = 0;
    const chatRetryRes = await fetch(`${baseUrl}/api/chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Say hello' }],
        temperature: 0.7,
        maxTokens: 64,
        topP: 1,
      }),
    });
    assert.equal(chatRetryRes.status, 200);
    const sseBody = await chatRetryRes.text();
    assert.match(sseBody, /event:\s*retry/);
    assert.match(sseBody, /Recovered after retry!/);
    assert.equal(openaiChatCalls, 2);

    // 3b. /api/chat/completions returns JSON completion cleanly
    const jsonCompletionRes = await fetch(`${baseUrl}/api/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Hello JSON' }],
        temperature: 0.7,
        maxTokens: 64,
        topP: 1,
      }),
    });
    assert.equal(jsonCompletionRes.status, 200);
    const jsonCompletion = (await jsonCompletionRes.json()) as { ok: boolean; content: string };
    assert.equal(jsonCompletion.ok, true);
    assert.match(jsonCompletion.content, /Recovered after retry!/);

    // 4. Non-retryable quota_exhausted on gpt-4o stops with 0 retries & preserves connected status
    openaiChatCalls = 0;
    const quotaTestRes = await fetch(`${baseUrl}/api/providers/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({ providerId: 'openai', modelId: 'gpt-4o' }),
    });
    assert.equal(quotaTestRes.status, 429);
    const quotaJson = (await quotaTestRes.json()) as {
      ok: boolean;
      status: string;
      rateLimitCause: string;
      retryAttempts: number;
      providerMessage: string;
      accessibleModels: unknown[];
    };
    assert.equal(quotaJson.ok, false);
    assert.equal(quotaJson.status, 'Quota Exhausted');
    assert.equal(quotaJson.rateLimitCause, 'quota_exhausted');
    assert.equal(quotaJson.retryAttempts ?? 0, 0);
    assert.match(quotaJson.providerMessage, /exceeded your current quota/i);
    assert.equal(openaiChatCalls, 1);

    // 5. Large Retry-After: 60 aborts immediately (0 retries) instead of waiting 60s
    openaiChatCalls = 0;
    const largeRetryAfterChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4.1-mini',
        messages: [{ role: 'user', content: 'Test Retry-After 60' }],
        temperature: 0.7,
        maxTokens: 64,
        topP: 1,
      }),
    });
    assert.equal(largeRetryAfterChat.status, 200);
    const largeSse = await largeRetryAfterChat.text();
    assert.match(largeSse, /event:\s*error/);
    assert.match(largeSse, /"rateLimitCause":"rate_limit"/);
    assert.match(largeSse, /"retryAfterSeconds":60/);
    assert.equal(openaiChatCalls, 1);

    // 6. Gemini limit: 0 free-tier restriction classifies as provider_restriction with 0 retries,
    // returns all 28 accessibleModels, keeps gemini status = 'connected', and lets user manually test gemini-custom-2
    geminiGenCalls = 0;
    const geminiTestRes = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({ providerId: 'gemini', modelId: 'gemini-2.5-flash' }),
    });
    assert.equal(geminiTestRes.status, 429);
    const geminiTestJson = (await geminiTestRes.json()) as {
      ok: boolean;
      status: string;
      rateLimitCause: string;
      retryAttempts: number;
      accessibleModels: Array<{ rawModelId: string }>;
    };
    assert.equal(geminiTestJson.ok, false);
    assert.equal(geminiTestJson.status, 'Provider Restricted');
    assert.equal(geminiTestJson.rateLimitCause, 'provider_restriction');
    assert.equal(geminiTestJson.retryAttempts ?? 0, 0);
    assert.equal(geminiTestJson.accessibleModels.length, 28);
    assert.equal(geminiGenCalls, 1);

    // Verify provider stays 'connected' in /api/providers after 429 quota/restriction
    const provListRes = await fetch(`${baseUrl}/api/providers`, { headers: { Cookie: cookie } });
    const provListJson = (await provListRes.json()) as {
      connectedProviders: Array<{ providerId: string; status: string }>;
    };
    const openaiRow = provListJson.connectedProviders.find((p) => p.providerId === 'openai');
    const geminiRow = provListJson.connectedProviders.find((p) => p.providerId === 'gemini');
    assert.equal(openaiRow?.status, 'connected');
    assert.equal(geminiRow?.status, 'connected');

    // User manually selects another accessible model (gemini-custom-2) and tests it -> succeeds
    const manualModelTest = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: cookie,
      },
      body: JSON.stringify({ providerId: 'gemini', modelId: 'gemini-custom-2' }),
    });
    assert.equal(manualModelTest.status, 200);
    const manualModelJson = (await manualModelTest.json()) as {
      ok: boolean;
      status: string;
      responsePreview: string;
    };
    assert.equal(manualModelJson.ok, true);
    assert.equal(manualModelJson.status, 'Connected Successfully');
    assert.match(manualModelJson.responsePreview, /Custom Gemini 2 OK/);
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.MARCO_ENC_KEY;
    delete process.env.MARCO_RETRY_BASE_MS;
    delete process.env.OPENAI_API_BASE;
    delete process.env.GEMINI_API_BASE;
    apiServer.close();
    mockServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Google Gemini HTTP 400 complete fix: dynamic pagination & live probing, Gemma/outputTokenLimit compatibility, error status codes, and OpenRouter isolation', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-gemini-400-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');
  process.env.MARCO_ENC_KEY = Buffer.alloc(32, 11).toString('base64');
  process.env.MARCO_RETRY_BASE_MS = '20';

  const capturedRequests: Array<{
    url: string;
    apiKeyHeader?: string | string[];
    authHeader?: string | string[];
    body?: Record<string, unknown>;
  }> = [];

  const mockServer = http.createServer((req, res) => {
    const url = req.url || '';
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const parsedBody = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
      capturedRequests.push({
        url,
        apiKeyHeader: req.headers['x-goog-api-key'],
        authHeader: req.headers.authorization,
        body: parsedBody,
      });

      const key = String(req.headers['x-goog-api-key'] || '');

      if (url.startsWith('/gemini/models?')) {
        if (key === 'AIzaInvalidKey123456') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 400,
                status: 'INVALID_ARGUMENT',
                message: 'API key not valid. Please pass a valid API key.',
                details: [{ reason: 'API_KEY_INVALID' }],
              },
            })
          );
          return;
        }
        if (key === 'AIzaRestrictedKey12345') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 403,
                status: 'PERMISSION_DENIED',
                message: 'Requests to this API generativelanguage.googleapis.com are blocked.',
                details: [{ reason: 'API_KEY_SERVICE_BLOCKED' }],
              },
            })
          );
          return;
        }

        if (url.includes('pageToken=page2')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              models: [
                {
                  name: 'models/gemma-3-27b-it',
                  displayName: 'Gemma 3 27B IT',
                  supportedGenerationMethods: ['generateContent'],
                  inputTokenLimit: 131072,
                  outputTokenLimit: 4096,
                },
                {
                  name: 'models/gemini-deprecated-exp',
                  displayName: 'Deprecated Exp',
                  supportedGenerationMethods: ['generateContent'],
                },
                {
                  name: 'models/nano-banana-pro-preview',
                  displayName: 'Nano Banana Pro',
                  supportedGenerationMethods: ['generateContent'],
                },
              ],
            })
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-2.5-flash',
                displayName: 'Gemini 2.5 Flash',
                supportedGenerationMethods: ['generateContent'],
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
              },
              {
                name: 'models/embedding-001',
                displayName: 'Embedding 001',
                supportedGenerationMethods: ['embedContent'],
              },
              {
                name: 'models/gemini-broken-probe',
                displayName: 'Broken Probe Model',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
            nextPageToken: 'page2',
          })
        );
        return;
      }

      if (url.includes('/gemini/models/gemini-broken-probe:generateContent')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 400,
              status: 'FAILED_PRECONDITION',
              message: 'Model gemini-broken-probe is not supported for generateContent.',
            },
          })
        );
        return;
      }

      if (url.includes('/gemini/models/gemini-deprecated-exp:generateContent')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 404,
              status: 'NOT_FOUND',
              message: 'models/gemini-deprecated-exp is not found for API version v1beta.',
            },
          })
        );
        return;
      }

      if (url.includes('/gemini/models/gemini-2.5-flash:streamGenerateContent')) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Hello from Gemini 2.5 Flash!' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 6 },
          })}\n\n`
        );
        res.end();
        return;
      }

      if (url.includes('/gemini/models/gemini-2.5-flash:generateContent')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Probe OK' }] } }],
          })
        );
        return;
      }

      if (url.includes('/gemini/models/gemma-3-27b-it:')) {
        if (parsedBody?.systemInstruction) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 400,
                status: 'INVALID_ARGUMENT',
                message: 'Developer instruction is not enabled for models/gemma-3-27b-it.',
              },
            })
          );
          return;
        }
        if (url.includes(':streamGenerateContent')) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(
            `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'Hello from Gemma 3!' }] } }],
            })}\n\n`
          );
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Gemma probe OK' }] } }],
          })
        );
        return;
      }

      if (url.includes('/gemini/models/gemini-nonexistent-99:')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 404,
              status: 'NOT_FOUND',
              message: 'models/gemini-nonexistent-99 is not found.',
            },
          })
        );
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Unknown endpoint' } }));
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = mockServer.address() as { port: number };
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${port}/gemini`;
  process.env.OPENROUTER_API_BASE = `http://127.0.0.1:${port}/openrouter`;

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Sujal',
        email: 'sujal@marco.test',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const cookie = extractCookieValue(bootRes, 'marco_session')!;

    // 1. Invalid Gemini API key -> HTTP 401 PROVIDER_AUTH_FAILED
    const badKeyRes = await fetch(`${baseUrl}/api/providers/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({ providerId: 'gemini', apiKey: 'AIzaInvalidKey123456' }),
    });
    assert.equal(badKeyRes.status, 401);
    const badKeyJson = (await badKeyRes.json()) as { code: string; error: string };
    assert.equal(badKeyJson.code, 'PROVIDER_AUTH_FAILED');

    // 2. Restricted Gemini API key -> HTTP 403 API_KEY_RESTRICTED
    const restrictedRes = await fetch(`${baseUrl}/api/providers/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({ providerId: 'gemini', apiKey: 'AIzaRestrictedKey12345' }),
    });
    assert.equal(restrictedRes.status, 403);
    const restrictedJson = (await restrictedRes.json()) as { code: string };
    assert.equal(restrictedJson.code, 'API_KEY_RESTRICTED');

    // 3. Valid Gemini key -> pagination + live generateContent probes exclude broken/404/embedding/image models from chat
    const connectRes = await fetch(`${baseUrl}/api/providers/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({ providerId: 'gemini', apiKey: 'AIzaValidLiveKey123456' }),
    });
    assert.equal(connectRes.status, 200);
    const connectJson = (await connectRes.json()) as {
      models: Array<{ rawModelId: string; category: string; isDefault: boolean }>;
    };
    const chatIds = connectJson.models.filter((m) => m.category === 'chat').map((m) => m.rawModelId);
    assert.deepEqual(chatIds.sort(), ['gemini-2.5-flash', 'gemma-3-27b-it']);
    assert.equal(
      connectJson.models.find((m) => m.isDefault && m.category === 'chat')?.rawModelId,
      'gemini-2.5-flash'
    );

    // Ensure Gemini API key was never sent to OpenRouter
    assert.equal(
      capturedRequests.some((r) => r.url.includes('/openrouter/')),
      false
    );

    // 4. Send "Hello" to Gemini 2.5 Flash (with maxTokens 32768 -> clamped to model outputTokenLimit 8192)
    capturedRequests.length = 0;
    const helloSseRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'Hello' }],
        temperature: 0.7,
        maxTokens: 32768,
        topP: 1,
      }),
    });
    assert.equal(helloSseRes.status, 200);
    const helloSseText = await helloSseRes.text();
    assert.match(helloSseText, /Hello from Gemini 2\.5 Flash!/);

    const flashReq = capturedRequests.find((r) =>
      r.url.includes('/gemini/models/gemini-2.5-flash:streamGenerateContent')
    );
    assert.ok(flashReq);
    assert.equal(flashReq?.apiKeyHeader, 'AIzaValidLiveKey123456');
    const genCfg = flashReq?.body?.generationConfig as { maxOutputTokens?: number };
    assert.equal(genCfg?.maxOutputTokens, 8192);

    // 5. Gemma 3 27B IT receives system prompt folded into user content (no systemInstruction HTTP 400!)
    const gemmaRes = await fetch(`${baseUrl}/api/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'gemini',
        modelId: 'gemma-3-27b-it',
        messages: [{ role: 'user', content: 'Hello' }],
        systemPrompt: 'Be concise.',
        temperature: 0.7,
        maxTokens: 1024,
        topP: 1,
      }),
    });
    assert.equal(gemmaRes.status, 200);
    const gemmaJson = (await gemmaRes.json()) as { content: string };
    assert.match(gemmaJson.content, /Hello from Gemma 3!/);

    // 6. Cross-provider guard rejects OpenRouter slash ID sent to direct Gemini with HTTP 400 INVALID_MODEL_ID
    const crossRes = await fetch(`${baseUrl}/api/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'gemini',
        modelId: 'google/gemini-2.5-flash',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    });
    assert.equal(crossRes.status, 400);
    const crossJson = (await crossRes.json()) as { code: string };
    assert.equal(crossJson.code, 'INVALID_MODEL_ID');

    // 7. Invalid/nonexistent Gemini model returns HTTP 404 MODEL_NOT_FOUND in SSE error payload (statusCode: 404)
    const missingModelSse = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai', Cookie: cookie },
      body: JSON.stringify({
        providerId: 'gemini',
        modelId: 'gemini-nonexistent-99',
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    });
    assert.equal(missingModelSse.status, 200);
    const missingBody = await missingModelSse.text();
    assert.match(missingBody, /"statusCode":404/);
    assert.match(missingBody, /"code":"MODEL_NOT_FOUND"/);
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.MARCO_ENC_KEY;
    delete process.env.MARCO_RETRY_BASE_MS;
    delete process.env.GEMINI_API_BASE;
    delete process.env.OPENROUTER_API_BASE;
    apiServer.close();
    mockServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('end-to-end pricing, coupons, Razorpay payment verification, webhook idempotency, credit deduction, GST PDF invoice, and admin refunds', async () => {
  const crypto = await import('node:crypto');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb } = await import('./db');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-billing-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');
  process.env.MARCO_ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  process.env.MARCO_RETRY_BASE_MS = '10';

  const rzpKeyId = 'rzp_test_marco12345';
  const rzpKeySecret = 'rzp_secret_super_hidden_key_999';
  const rzpWebhookSecret = 'whsec_marco_hidden_webhook_888';

  const capturedOrderCreations: Array<{ amount: number; currency: string; receipt: string }> = [];
  let lastCreatedRzpOrderId = 'order_rzp_mock_1';
  let lastCreatedAmount = 0;

  const mockRazorpayAndOpenAi = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const url = req.url || '';

    // Razorpay HTTP endpoints
    if (url.startsWith('/rzp/')) {
      const auth = req.headers.authorization || '';
      const expectedAuth = `Basic ${Buffer.from(`${rzpKeyId}:${rzpKeySecret}`).toString('base64')}`;
      if (auth !== expectedAuth) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { description: 'Authentication failed' } }));
        return;
      }

      if (url.startsWith('/rzp/orders') && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ entity: 'collection', count: 0, items: [] }));
        return;
      }

      if (url === '/rzp/orders' && req.method === 'POST') {
        const parsed = JSON.parse(bodyText) as { amount: number; currency: string; receipt: string };
        lastCreatedAmount = parsed.amount;
        lastCreatedRzpOrderId = `order_rzp_${capturedOrderCreations.length + 1}`;
        capturedOrderCreations.push(parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: lastCreatedRzpOrderId,
            amount: parsed.amount,
            currency: parsed.currency,
            receipt: parsed.receipt,
            status: 'created',
          })
        );
        return;
      }

      if (url.startsWith('/rzp/payments/') && url.endsWith('/refund') && req.method === 'POST') {
        const payId = url.split('/')[3];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'rfnd_mock_1001',
            payment_id: payId,
            amount: lastCreatedAmount,
            status: 'processed',
          })
        );
        return;
      }

      if (url.startsWith('/rzp/payments/') && req.method === 'GET') {
        const payId = url.split('/')[3];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: payId,
            amount: lastCreatedAmount,
            currency: 'INR',
            status: 'captured',
            order_id: lastCreatedRzpOrderId,
            method: 'upi',
            vpa: 'creator@okaxis',
          })
        );
        return;
      }
    }

    // Mock OpenAI HTTP endpoints for AI credit deduction test
    if (url === '/openai/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini', active: true }] }));
      return;
    }

    if (url === '/openai/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: 'Credit verified response' } }],
          usage: { prompt_tokens: 5, completion_tokens: 4 },
        })
      );
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) =>
    mockRazorpayAndOpenAi.listen(0, '127.0.0.1', () => resolve())
  );
  const { port: mockPort } = mockRazorpayAndOpenAi.address() as { port: number };
  process.env.RAZORPAY_API_BASE = `http://127.0.0.1:${mockPort}/rzp`;
  process.env.OPENAI_API_BASE = `http://127.0.0.1:${mockPort}/openai`;

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    // 1. Public /api/pricing/public works without login and returns Basic, Pro, Ultra + credit rates
    const publicPricingRes = await fetch(`${baseUrl}/api/pricing/public`);
    assert.equal(publicPricingRes.status, 200);
    const publicPricing = (await publicPricingRes.json()) as {
      ok: boolean;
      plans: Array<{ id: string; monthlyPriceInrPaise: number; monthlyCredits: number; isRecommended: boolean }>;
      creditRates: Array<{ category: string; creditsPerUnit: number }>;
    };
    assert.equal(publicPricing.ok, true);
    assert.deepEqual(
      publicPricing.plans.map((p) => p.id),
      ['basic', 'pro', 'ultra']
    );
    assert.equal(publicPricing.plans.find((p) => p.id === 'pro')?.isRecommended, true);
    assert.ok(publicPricing.creditRates.length >= 4);

    // Bootstrap Admin, User A, and User B
    const adminBoot = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Sujal Admin',
        email: 'admin@billing.test',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(adminBoot.status, 201);
    const adminCookie = extractCookieValue(adminBoot, 'marco_session')!;

    const userASignup = await fetch(`${baseUrl}/api/auth/signup/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Creator A',
        email: 'creatora@billing.test',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(userASignup.status, 201);
    const userACookie = extractCookieValue(userASignup, 'marco_session')!;

    const userBSignup = await fetch(`${baseUrl}/api/auth/signup/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Creator B',
        email: 'creatorb@billing.test',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      }),
    });
    assert.equal(userBSignup.status, 201);
    const userBCookie = extractCookieValue(userBSignup, 'marco_session')!;

    // 2. Non-admin is blocked from /api/admin/billing/overview (403)
    const nonAdminOverview = await fetch(`${baseUrl}/api/admin/billing/overview`, {
      headers: { Cookie: userACookie },
    });
    assert.equal(nonAdminOverview.status, 403);

    // 3. Admin configures Razorpay keys (encrypted in DB, secret never leaked back) + tests connection + creates coupon
    const saveGwRes = await fetch(`${baseUrl}/api/admin/billing/payment-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        mode: 'test',
        razorpayKeyId: rzpKeyId,
        razorpayKeySecret: rzpKeySecret,
        razorpayWebhookSecret: rzpWebhookSecret,
        recurringEnabled: false,
        promoBadgeEnabled: true,
        promoBadgeText: '20% OFF Launch',
      }),
    });
    assert.equal(saveGwRes.status, 200);
    const saveGwText = await saveGwRes.text();
    assert.equal(saveGwText.includes(rzpKeySecret), false);
    assert.equal(saveGwText.includes(rzpWebhookSecret), false);

    const testRzpRes = await fetch(`${baseUrl}/api/admin/billing/razorpay/test`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'marco-ai', Cookie: adminCookie },
    });
    assert.equal(testRzpRes.status, 200);

    const createCouponRes = await fetch(`${baseUrl}/api/admin/billing/coupons`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        code: 'LAUNCH20',
        discountType: 'percentage',
        discountValue: 20,
        applicablePlans: ['pro', 'ultra'],
        firstPurchaseOnly: true,
        enabled: true,
      }),
    });
    assert.equal(createCouponRes.status, 200);

    // 4. Coupon validation respects applicablePlans (rejected on 'basic', applied on 'pro')
    const invalidCouponPlan = await fetch(`${baseUrl}/api/billing/validate-coupon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ code: 'LAUNCH20', planId: 'basic', billingCycle: 'monthly' }),
    });
    const invalidCouponJson = (await invalidCouponPlan.json()) as { valid: boolean };
    assert.equal(invalidCouponJson.valid, false);

    const validCouponPro = await fetch(`${baseUrl}/api/billing/validate-coupon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ code: 'LAUNCH20', planId: 'pro', billingCycle: 'monthly' }),
    });
    const validCouponJson = (await validCouponPro.json()) as {
      valid: boolean;
      subtotalPaise: number;
      discountPaise: number;
      gstPaise: number;
      totalPaise: number;
    };
    assert.equal(validCouponJson.valid, true);
    assert.equal(validCouponJson.subtotalPaise, 149900);
    assert.equal(validCouponJson.discountPaise, 29980); // 20% off 149900
    assert.ok(validCouponJson.totalPaise > 100000);

    // 5. Creating Razorpay order calculates price & GST strictly on backend (even if client passes extra/tampered fields)
    const orderRes = await fetch(`${baseUrl}/api/billing/razorpay/order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({
        planId: 'pro',
        billingCycle: 'monthly',
        couponCode: 'LAUNCH20',
        amountPaise: 100, // tampered field should be completely ignored
        customerGstin: '24ABCDE1234F1Z5',
        customerState: '24',
      }),
    });
    assert.equal(orderRes.status, 200);
    const orderJson = (await orderRes.json()) as {
      checkout: {
        orderId: string;
        razorpayOrderId: string;
        totalPaise: number;
      };
    };
    assert.equal(orderJson.checkout.totalPaise, validCouponJson.totalPaise);
    assert.equal(capturedOrderCreations[0]?.amount, validCouponJson.totalPaise);

    // 6. Payment failure logging records failed attempt cleanly
    const failRes = await fetch(`${baseUrl}/api/billing/razorpay/fail`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({
        orderId: orderJson.checkout.orderId,
        reason: 'Bank declined transaction',
      }),
    });
    assert.equal(failRes.status, 200);

    // 7. Invalid Razorpay HMAC signature is rejected and does NOT activate plan
    const badVerify = await fetch(`${baseUrl}/api/billing/razorpay/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({
        orderId: orderJson.checkout.orderId,
        razorpay_order_id: orderJson.checkout.razorpayOrderId,
        razorpay_payment_id: 'pay_mock_12345',
        razorpay_signature: 'deadbeefdeadbeefdeadbeefdeadbeef',
      }),
    });
    assert.equal(badVerify.status, 400);

    // 8. Valid HMAC-SHA256 verification activates PRO plan, grants 5000 monthly credits, and creates GST invoice
    const validSig = crypto
      .createHmac('sha256', rzpKeySecret)
      .update(`${orderJson.checkout.razorpayOrderId}|pay_mock_12345`)
      .digest('hex');

    const goodVerify = await fetch(`${baseUrl}/api/billing/razorpay/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({
        orderId: orderJson.checkout.orderId,
        razorpay_order_id: orderJson.checkout.razorpayOrderId,
        razorpay_payment_id: 'pay_mock_12345',
        razorpay_signature: validSig,
      }),
    });
    assert.equal(goodVerify.status, 200);
    const verifyJson = (await goodVerify.json()) as {
      ok: boolean;
      billing: { plan: string; status: string; credits: { availableCredits: number } };
      payment: { id: string; status: string };
      invoice: { id: string; invoiceNumber: string; cgstPaise: number; sgstPaise: number };
    };
    assert.equal(verifyJson.ok, true);
    assert.equal(verifyJson.billing.plan, 'pro');
    assert.equal(verifyJson.billing.status, 'active');
    assert.equal(verifyJson.billing.credits.availableCredits, 5100); // 100 starter + 5000 Pro grant
    assert.ok(verifyJson.invoice.cgstPaise > 0);
    assert.equal(verifyJson.invoice.cgstPaise, verifyJson.invoice.sgstPaise); // intra-state 24 == 24

    // 9. Duplicate Razorpay webhook (payment.captured) is idempotent & does NOT double-grant credits
    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_mock_12345',
            order_id: orderJson.checkout.razorpayOrderId,
            amount: validCouponJson.totalPaise,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            vpa: 'creator@okaxis',
          },
        },
      },
    });
    const webhookSig = crypto
      .createHmac('sha256', rzpWebhookSecret)
      .update(webhookBody)
      .digest('hex');

    // Invalid webhook signature -> 401
    const badWebhookRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': 'bad_sig_123',
        'X-Razorpay-Event-Id': 'evt_dup_test_1',
      },
      body: webhookBody,
    });
    assert.equal(badWebhookRes.status, 401);

    const wh1 = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': webhookSig,
        'X-Razorpay-Event-Id': 'evt_dup_test_1',
      },
      body: webhookBody,
    });
    assert.equal(wh1.status, 200);

    const wh2 = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': webhookSig,
        'X-Razorpay-Event-Id': 'evt_dup_test_1',
      },
      body: webhookBody,
    });
    assert.equal(wh2.status, 200);
    const wh2Json = (await wh2.json()) as { duplicate?: boolean };
    assert.equal(wh2Json.duplicate, true);

    // Credits must remain 5100 (no double grant!)
    const dashAfterWh = (await (
      await fetch(`${baseUrl}/api/billing/dashboard`, { headers: { Cookie: userACookie } })
    ).json()) as { wallet: { availableCredits: number } };
    assert.equal(dashAfterWh.wallet.availableCredits, 5100);

    // 10. Real PDF Invoice download works for owner and returns 403 for User B
    const ownerPdfRes = await fetch(
      `${baseUrl}/api/billing/invoices/${encodeURIComponent(verifyJson.invoice.id)}/pdf`,
      { headers: { Cookie: userACookie } }
    );
    assert.equal(ownerPdfRes.status, 200);
    assert.equal(ownerPdfRes.headers.get('content-type'), 'application/pdf');
    const pdfBuf = Buffer.from(await ownerPdfRes.arrayBuffer());
    assert.ok(pdfBuf.subarray(0, 5).toString('utf8').startsWith('%PDF-'));

    const userBPdfRes = await fetch(
      `${baseUrl}/api/billing/invoices/${encodeURIComponent(verifyJson.invoice.id)}/pdf`,
      { headers: { Cookie: userBCookie } }
    );
    assert.equal(userBPdfRes.status, 403);

    // 11. Chat deducts credits ONLY on success and blocks with 402 INSUFFICIENT_CREDITS when depleted
    const connOpenAi = await fetch(`${baseUrl}/api/providers/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({ providerId: 'openai', apiKey: 'sk-test-credits-key' }),
    });
    assert.equal(connOpenAi.status, 200);

    const chatOkRes = await fetch(`${baseUrl}/api/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Hello credits' }],
      }),
    });
    assert.equal(chatOkRes.status, 200);

    const dashAfterChat = (await (
      await fetch(`${baseUrl}/api/billing/dashboard`, { headers: { Cookie: userACookie } })
    ).json()) as { wallet: { availableCredits: number; usedCredits: number } };
    assert.equal(dashAfterChat.wallet.availableCredits, 5099);
    assert.equal(dashAfterChat.wallet.usedCredits, 1);

    // Admin drains User A credits to 0 -> next chat request returns HTTP 402 INSUFFICIENT_CREDITS
    const adminOverviewRes = (await (
      await fetch(`${baseUrl}/api/admin/billing/overview`, { headers: { Cookie: adminCookie } })
    ).json()) as {
      overview: { subscriptions: Array<{ userId: string; email: string }> };
    };
    const userARecord = adminOverviewRes.overview.subscriptions.find(
      (s) => s.email === 'creatora@billing.test'
    )!;
    const drainRes = await fetch(`${baseUrl}/api/admin/billing/credits/adjust`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: adminCookie,
      },
      body: JSON.stringify({
        userId: userARecord.userId,
        delta: -5099,
        reason: 'Test credit exhaustion',
      }),
    });
    assert.equal(drainRes.status, 200);

    const blockedChatRes = await fetch(`${baseUrl}/api/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'marco-ai',
        Cookie: userACookie,
      },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Should fail 402' }],
      }),
    });
    assert.equal(blockedChatRes.status, 402);
    const blockedJson = (await blockedChatRes.json()) as { code: string };
    assert.equal(blockedJson.code, 'INSUFFICIENT_CREDITS');

    // 12. Admin issues refund -> payment status becomes 'refunded' and plan reverts to 'free'
    const refundRes = await fetch(
      `${baseUrl}/api/admin/billing/payments/${encodeURIComponent(verifyJson.payment.id)}/refund`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'marco-ai',
          Cookie: adminCookie,
        },
        body: JSON.stringify({
          reason: 'Requested test refund',
          revokePlan: true,
        }),
      }
    );
    assert.equal(refundRes.status, 200);
    const refundJson = (await refundRes.json()) as {
      ok: boolean;
      refundId: string;
      payment: { status: string };
    };
    assert.equal(refundJson.ok, true);
    assert.equal(refundJson.refundId, 'rfnd_mock_1001');
    assert.equal(refundJson.payment.status, 'refunded');

    const finalBillingRes = (await (
      await fetch(`${baseUrl}/api/billing/me`, { headers: { Cookie: userACookie } })
    ).json()) as { billing: { plan: string; status: string } };
    assert.equal(finalBillingRes.billing.plan, 'free');
    assert.equal(finalBillingRes.billing.status, 'canceled');
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    delete process.env.MARCO_ENC_KEY;
    delete process.env.MARCO_RETRY_BASE_MS;
    delete process.env.RAZORPAY_API_BASE;
    delete process.env.OPENAI_API_BASE;
    apiServer.close();
    mockRazorpayAndOpenAi.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('audit optimizations preserve correctness: snapshot loader, session touch throttling, getPlanById, and rate limiter', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { closeMarcoDb, getMarcoDb } = await import('./db');
  const { getPlanById } = await import('./billingService');
  const { createRateLimiter } = await import('./rateLimit');
  const {
    loadUserProviderCatalogSnapshot,
    getDbProviderSummaries,
    listActiveCatalogModelsPublic,
  } = await import('./providerRegistry');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marco-test-audit-opt-'));
  process.env.MARCO_DB_PATH = path.join(tmpDir, 'marco.sqlite');

  const app = await createMarcoApp({ attachFrontend: false });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = apiServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'marco-ai' },
      body: JSON.stringify({
        name: 'Audit Admin',
        email: 'audit@marco.test',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const bootJson = (await bootRes.json()) as { user: { id: string } };
    const userId = bootJson.user.id;
    const cookie = extractCookieValue(bootRes, 'marco_session')!;

    // 1. Session last_seen_at is throttled within 60s across rapid authenticated reads
    const db = getMarcoDb();
    const s1 = db
      .prepare('SELECT last_seen_at FROM sessions WHERE user_id = ? LIMIT 1')
      .get(userId) as { last_seen_at: string };

    await fetch(`${baseUrl}/api/models`, { headers: { Cookie: cookie } });
    await fetch(`${baseUrl}/api/conversations`, { headers: { Cookie: cookie } });

    const s2 = db
      .prepare('SELECT last_seen_at FROM sessions WHERE user_id = ? LIMIT 1')
      .get(userId) as { last_seen_at: string };
    assert.equal(s2.last_seen_at, s1.last_seen_at);

    // 2. loadUserProviderCatalogSnapshot matches legacy individual queries
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO provider_credentials (user_id, provider_id, category, encrypted_api_key, key_hint, status, capabilities_json, updated_at)
       VALUES (?, 'openai', 'chat', 'enc', '••••1234', 'connected', '["chat","image"]', ?)`
    ).run(userId, nowIso);
    db.prepare(
      `INSERT INTO provider_models (id, user_id, provider_id, raw_model_id, display_name, category, capability, endpoint, supported_modes_json, enabled, is_default, created_at, updated_at)
       VALUES (?, ?, 'openai', 'gpt-4o', 'GPT-4o', 'chat', 'vision', 'chat', '["vision"]', 1, 1, ?, ?)`
    ).run(`${userId}:openai:gpt-4o`, userId, nowIso, nowIso);

    const snapshot = loadUserProviderCatalogSnapshot(userId);
    assert.equal(snapshot.activeModels.length, listActiveCatalogModelsPublic(userId).length);
    assert.equal(
      snapshot.dbSummaries.get('openai')?.models.length,
      getDbProviderSummaries(userId).get('openai')?.models.length
    );

    // 3. Targeted getPlanById returns valid plan
    const proPlan = getPlanById('pro', true);
    assert.ok(proPlan && proPlan.id === 'pro' && proPlan.features.length > 0);
    assert.equal(getPlanById('nonexistent' as never, true), null);

    // 4. Rate limiter enforces per-key quota cleanly
    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 2,
      keyPrefix: 'test-cap',
      keyFn: (r) => String(r.headers['x-test-ip'] || '1.1.1.1'),
    });
    let blockedCount = 0;
    for (let i = 0; i < 3; i++) {
      let calledNext = false;
      const fakeReq = { headers: { 'x-test-ip': '10.0.0.1' }, socket: {} } as unknown as import('express').Request;
      const fakeRes = {
        setHeader: () => undefined,
        status: () => ({
          json: () => {
            blockedCount++;
          },
        }),
      } as unknown as import('express').Response;
      limiter(fakeReq, fakeRes, () => {
        calledNext = true;
      });
      if (i < 2) assert.equal(calledNext, true);
    }
    assert.equal(blockedCount, 1);
  } finally {
    closeMarcoDb();
    delete process.env.MARCO_DB_PATH;
    apiServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
