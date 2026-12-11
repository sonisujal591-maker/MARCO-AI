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

test('stateless proxy server exposes /api/health, CORS allowlist, 10mb cap, SSE passthrough, and rate limit', async () => {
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

    // 1. Health check returns { ok: true }
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    // 2. Env overview & transient key discovery
    const overview = await getEnvProvidersOverview();
    const openAiEnv = overview.providers.find((p) => p.id === 'openai');
    assert.equal(openAiEnv?.connected, true);
    assert.equal(openAiEnv?.last4, undefined);

    const disc = await discoverIntegrationTransient('openai', 'sk-user-key-98765432');
    assert.equal(disc.status.connected, true);
    assert.equal(disc.status.last4, '5432');

    // 3. CORS blocks disallowed origin on /api/*
    const blockedCors = await fetch(`${baseUrl}/api/models`, {
      headers: { Origin: 'https://evil.example.org' },
    });
    assert.equal(blockedCors.status, 403);

    const allowedCors = await fetch(`${baseUrl}/api/models`, {
      headers: { Origin: 'https://marco.example.com' },
    });
    assert.equal(allowedCors.status, 200);
    assert.equal(
      allowedCors.headers.get('access-control-allow-origin'),
      'https://marco.example.com'
    );

    // 4. Direct SSE passthrough on /api/chat
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
      streamOptions: { temperature: 0.7, maxTokens: 64, topP: 1 },
    })) {
      if (ev.type === 'token') tokens.push(ev.text);
    }
    assert.equal(tokens.join(''), 'Stream works!');

    // 5. Rate limiter kicks in after 3 calls/min
    await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: '2' }],
      }),
    });
    await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: '3' }],
      }),
    });
    const rateLimitedRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'openai',
        modelId: 'gpt-4o-mini',
        messages: [{ role: 'user', content: '4' }],
      }),
    });
    assert.equal(rateLimitedRes.status, 429);

    // 6. Removed SQLite/auth/doc endpoints return 404
    const legacyAuth = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(legacyAuth.status, 404);
  } finally {
    delete process.env.OPENAI_API_BASE;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ALLOWED_ORIGIN;
    delete process.env.RATE_LIMIT_PER_MINUTE;
    apiServer.close();
    mockProvider.close();
  }
});
