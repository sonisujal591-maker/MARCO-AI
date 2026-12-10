import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  disconnectProviderCredential,
  getConnectedProviders,
  getProviderAccountState,
  recordProviderProbeResult,
  saveProviderConfiguration,
} from './credentialVault';
import { testAndDiscoverProvider } from './providerAdapters';
import {
  ProviderEngineError,
  executeTextGeneration,
  routeConnectedProviderRequest,
  streamTextGeneration,
  testProviderConnection,
} from './providerEngine';
import { parseAndMapProviderError } from './providerErrorHandler';

test('parseAndMapProviderError handles 400/401/402/403/404/408/413/429/500/502/503 with structured fields and zero secret leaks', () => {
  const err400 = parseAndMapProviderError({
    providerId: 'openai',
    httpStatus: 400,
    rawBody: JSON.stringify({ error: { message: 'Unsupported parameter max_tokens' } }),
  });
  assert.equal(err400.httpStatus, 400);
  assert.equal(err400.connectionState, 'PROVIDER_UNAVAILABLE');
  assert.ok(err400.reason.includes('Unsupported parameter'));
  assert.ok(err400.suggestedSolution.length > 0);

  const err401 = parseAndMapProviderError({
    providerId: 'openai',
    httpStatus: 401,
    rawBody: JSON.stringify({ error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } }),
  });
  assert.equal(err401.httpStatus, 401);
  assert.equal(err401.code, 'AUTHENTICATION_FAILED');
  assert.equal(err401.connectionState, 'AUTHENTICATION_FAILED');

  const err402 = parseAndMapProviderError({
    providerId: 'openrouter',
    httpStatus: 402,
    rawBody: JSON.stringify({
      error: {
        message: 'Insufficient credits. Add credits to continue (sk-or-v1-secret1234567890).',
        code: 402,
      },
    }),
  });
  assert.equal(err402.statusCode, 402);
  assert.equal(err402.httpStatus, 402);
  assert.equal(err402.code, 'BILLING_REQUIRED');
  assert.equal(err402.connectionState, 'BILLING_REQUIRED');
  assert.ok(!err402.message.includes('secret1234567890'));
  assert.ok(!err402.reason.includes('secret1234567890'));

  const geminiFreeTier403 = parseAndMapProviderError({
    providerId: 'gemini',
    httpStatus: 403,
    rawBody: JSON.stringify({
      error: {
        code: 403,
        message: 'Gemini free tier is not available in your country. Please set up billing in Google AI Studio.',
        status: 'PERMISSION_DENIED',
      },
    }),
  });
  assert.equal(geminiFreeTier403.httpStatus, 403);
  assert.equal(geminiFreeTier403.connectionState, 'BILLING_REQUIRED');
  assert.equal(geminiFreeTier403.code, 'BILLING_REQUIRED');
  assert.ok(geminiFreeTier403.suggestedSolution.toLowerCase().includes('billing'));

  const err403Perm = parseAndMapProviderError({
    providerId: 'anthropic',
    httpStatus: 403,
    rawBody: JSON.stringify({ error: { message: 'Organization access forbidden' } }),
  });
  assert.equal(err403Perm.httpStatus, 403);
  assert.equal(err403Perm.connectionState, 'PERMISSION_DENIED');

  const err404 = parseAndMapProviderError({
    providerId: 'groq',
    httpStatus: 404,
    rawBody: JSON.stringify({ error: { message: 'Model not found', code: 'model_not_found' } }),
  });
  assert.equal(err404.httpStatus, 404);
  assert.equal(err404.code, 'MODEL_NOT_FOUND');

  const err408 = parseAndMapProviderError({
    providerId: 'deepseek',
    httpStatus: 408,
    rawBody: 'Request timeout',
  });
  assert.equal(err408.httpStatus, 408);

  const err413 = parseAndMapProviderError({
    providerId: 'mistral',
    httpStatus: 413,
    rawBody: 'Payload too large',
  });
  assert.equal(err413.httpStatus, 413);

  const err429 = parseAndMapProviderError({
    providerId: 'openai',
    httpStatus: 429,
    rawBody: JSON.stringify({ error: { message: 'Rate limit reached', code: 'rate_limit_exceeded' } }),
    headers: { 'retry-after': '12' },
  });
  assert.equal(err429.httpStatus, 429);
  assert.equal(err429.connectionState, 'RATE_LIMITED');
  assert.equal(err429.retryAfterSeconds, 12);
  assert.ok(err429.message.includes('12s'));

  for (const status of [500, 502, 503]) {
    const serverErr = parseAndMapProviderError({
      providerId: 'xai',
      httpStatus: status,
      rawBody: 'Upstream outage',
    });
    assert.equal(serverErr.httpStatus, status);
    assert.equal(serverErr.connectionState, 'PROVIDER_UNAVAILABLE');
    const info = serverErr.toErrorInfo();
    assert.equal(info.providerId, 'xai');
    assert.equal(info.providerName, 'xAI Grok');
    assert.equal(info.httpStatus, status);
    assert.ok(info.suggestedSolution.length > 0);
  }
});

test('Gemini GET /models 200 + generateContent 403 billing failure is classified as BILLING_REQUIRED and excluded from connectedProviders', async () => {
  const scopeId = 'session:gemini-403-probe';
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/models?')) {
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        error: {
          code: 403,
          message: 'Free tier is not available in your region. Set up billing to continue.',
          status: 'PERMISSION_DENIED',
        },
      }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const probe = await testAndDiscoverProvider({
    providerId: 'gemini',
    apiKey: 'AIzaSyFakeFreeTierRestricted123456',
    fetchImpl: mockFetch,
  });

  assert.equal(probe.ok, false);
  assert.equal(probe.httpStatus, 403);
  assert.equal(probe.connectionState, 'BILLING_REQUIRED');
  assert.equal(probe.discoveredModels.length, 0);

  saveProviderConfiguration({
    scopeId,
    userId: null,
    providerId: 'gemini',
    selectedModelId: 'gemini-2.5-flash',
    storageMode: 'session_only',
    apiKey: 'AIzaSyFakeFreeTierRestricted123456',
  });

  recordProviderProbeResult({
    scopeId,
    providerId: 'gemini',
    status: 'connection_error',
    connectionState: probe.connectionState,
    verified: false,
    httpStatus: probe.httpStatus,
    latencyMs: probe.latencyMs,
    errorCode: probe.errorCode,
    error: probe.reason || probe.message,
    suggestedSolution: probe.suggestedSolution,
  });

  const connected = getConnectedProviders({ scopeId, userId: null });
  assert.equal(connected.length, 0);
});

test('multi-provider isolation, zero retries on 4xx, streaming TTFT telemetry, and connected-only routing', async () => {
  let chatCompletionCalls = 0;
  let modelsCalls = 0;
  let forceMode: 'ok' | '402' | '401' | '403' | '429' | 'no-models-endpoint' = 'ok';

  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || '';
    if (req.url === '/v1/auth/key') {
      if (forceMode === '402') {
        res.writeHead(402, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Insufficient OpenRouter credits', code: 402 } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { limit_remaining: 9.5, is_free_tier: false } }));
      return;
    }

    if (req.url === '/v1/models' && req.method === 'GET') {
      modelsCalls += 1;
      if (forceMode === '401' || auth === 'Bearer invalid-key') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid API key', code: 'invalid_api_key' } }));
        return;
      }
      if (forceMode === '402') {
        res.writeHead(402, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Payment required: balance depleted' } }));
        return;
      }
      if (forceMode === '429') {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '7' });
        res.end(JSON.stringify({ error: { message: 'Too many requests', code: 'rate_limit_exceeded' } }));
        return;
      }
      if (forceMode === 'no-models-endpoint') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Not Found' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'custom-llama-4-maverick' },
            { id: 'gpt-4.1-mini' },
          ],
        })
      );
      return;
    }

    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      chatCompletionCalls += 1;
      if (forceMode === '402') {
        res.writeHead(402, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Insufficient balance for completion' } }));
        return;
      }
      if (forceMode === '403') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Access denied for this project' } }));
        return;
      }

      let rawBody = '';
      req.on('data', (chunk) => (rawBody += chunk));
      req.on('end', () => {
        const parsed = JSON.parse(rawBody || '{}') as { stream?: boolean; model?: string };
        if (parsed.stream) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`);
          setTimeout(() => {
            res.write(
              `data: ${JSON.stringify({
                choices: [{ delta: { content: 'world' } }],
                usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
              })}\n\n`
            );
            res.end('data: [DONE]\n\n');
          }, 15);
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [{ message: { content: `Echo from ${parsed.model}` } }],
              usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 },
            })
          );
        }
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/v1`;
  const scopeId = 'session:unit-test-scope';

  try {
    // 1. OpenRouter probe with verifyGeneration: false runs GET only
    const orProbeNonBillable = await testAndDiscoverProvider({
      providerId: 'openrouter',
      apiKey: 'sk-or-v1-validtestkey123456',
      verifyGeneration: false,
      baseUrlOverrideForTest: baseUrl,
    });
    assert.equal(orProbeNonBillable.ok, true);
    assert.equal(orProbeNonBillable.creditInfo, '$9.50 remaining');
    assert.ok(orProbeNonBillable.discoveredModels.some((m) => m.id === 'custom-llama-4-maverick'));
    assert.equal(chatCompletionCalls, 0);
    assert.equal(modelsCalls, 1);

    // 2. Default verification includes real generation probe
    const orProbeFull = await testAndDiscoverProvider({
      providerId: 'openrouter',
      apiKey: 'sk-or-v1-validtestkey123456',
      baseUrlOverrideForTest: baseUrl,
    });
    assert.equal(orProbeFull.ok, true);
    assert.equal(chatCompletionCalls, 1);

    // 3. Save custom provider + unverified openai key; only verified connected provider appears in getConnectedProviders()
    const rawSecret = 'sk-custom-super-secret-value-998877';
    saveProviderConfiguration({
      scopeId,
      userId: null,
      providerId: 'custom',
      selectedModelId: 'custom-llama-4-maverick',
      storageMode: 'session_only',
      apiKey: rawSecret,
      customBaseUrl: baseUrl,
      providerLabel: 'Mock Gateway',
    });
    saveProviderConfiguration({
      scopeId,
      userId: null,
      providerId: 'openai',
      selectedModelId: 'gpt-4.1-mini',
      storageMode: 'session_only',
      apiKey: 'sk-unverified-openai-key-123456',
    });

    const testRes = await testProviderConnection({
      scopeId,
      userId: null,
      providerId: 'custom',
      baseUrlOverrideForTest: baseUrl,
    });
    assert.equal(testRes.status, 'connected');
    assert.equal(testRes.verified, true);

    const connectedOnly = getConnectedProviders({ scopeId, userId: null });
    assert.deepEqual(
      connectedOnly.map((p) => p.providerId),
      ['custom']
    );

    const state = getProviderAccountState({ scopeId, userId: null, providerId: 'custom' });
    assert.equal(state.status, 'connected');
    assert.equal(state.verified, true);
    assert.equal(state.maskedHint, '••••••••••••');
    assert.ok(!JSON.stringify(state).includes(rawSecret));

    // Connected-only router rejects unverified/unconnected provider
    assert.throws(
      () =>
        routeConnectedProviderRequest({
          scopeId,
          userId: null,
          requestedProviderId: 'openai',
        }),
      (err: unknown) => err instanceof ProviderEngineError && err.code === 'PROVIDER_NOT_CONNECTED'
    );

    // 4. Execute non-streaming & streaming completions with real TTFT + requestStartTime
    const execRes = await executeTextGeneration({
      scopeId,
      userId: null,
      providerId: 'custom',
      modelId: 'custom-llama-4-maverick',
      messages: [{ role: 'user', content: 'Hi' }],
      baseUrlOverrideForTest: baseUrl,
    });
    assert.equal(execRes.text, 'Echo from custom-llama-4-maverick');
    assert.equal(execRes.usage.totalTokens, 7);
    assert.ok(execRes.requestStartTime.length > 10);

    let streamedText = '';
    const streamRes = await streamTextGeneration({
      scopeId,
      userId: null,
      providerId: 'custom',
      modelId: 'custom-llama-4-maverick',
      messages: [{ role: 'user', content: 'Stream hi' }],
      baseUrlOverrideForTest: baseUrl,
      onChunk: (piece) => {
        streamedText += piece;
      },
    });
    assert.equal(streamedText, 'Hello world');
    assert.equal(streamRes.text, 'Hello world');
    assert.ok(streamRes.firstTokenLatencyMs !== null && streamRes.firstTokenLatencyMs >= 0);

    // 5. Verify HTTP 402 is NEVER retried automatically
    forceMode = '402';
    const callsBefore402 = chatCompletionCalls;
    await assert.rejects(
      async () => {
        await executeTextGeneration({
          scopeId,
          userId: null,
          providerId: 'custom',
          modelId: 'custom-llama-4-maverick',
          messages: [{ role: 'user', content: 'Test 402' }],
          baseUrlOverrideForTest: baseUrl,
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ProviderEngineError);
        assert.equal(err.httpStatus, 402);
        assert.equal(err.code, 'BILLING_REQUIRED');
        return true;
      }
    );
    assert.equal(chatCompletionCalls, callsBefore402 + 1); // Strictly 1 attempt, zero retries!

    // Runtime 403 revokes verified connected status automatically
    forceMode = '403';
    const callsBefore403 = chatCompletionCalls;
    await assert.rejects(
      async () => {
        await executeTextGeneration({
          scopeId,
          userId: null,
          providerId: 'custom',
          modelId: 'custom-llama-4-maverick',
          messages: [{ role: 'user', content: 'Test 403' }],
          baseUrlOverrideForTest: baseUrl,
        });
      },
      (err: unknown) => err instanceof ProviderEngineError && err.httpStatus === 403
    );
    assert.equal(chatCompletionCalls, callsBefore403 + 1); // Zero retries on 403!
    assert.equal(getConnectedProviders({ scopeId, userId: null }).length, 0);

    // 6. Verify HTTP 429 propagates Retry-After cleanly
    forceMode = '429';
    const rateProbe = await testProviderConnection({
      scopeId,
      userId: null,
      providerId: 'custom',
      baseUrlOverrideForTest: baseUrl,
    });
    assert.equal(rateProbe.status, 'connection_error');
    assert.equal(rateProbe.httpStatus, 429);
    assert.equal(rateProbe.retryAfterSeconds, 7);

    // 7. Verify custom endpoint without GET /models prompts billable confirmation first
    forceMode = 'no-models-endpoint';
    const noModelsProbe = await testAndDiscoverProvider({
      providerId: 'custom',
      apiKey: rawSecret,
      customBaseUrl: baseUrl,
      allowBillableProbe: false,
    });
    assert.equal(noModelsProbe.ok, false);
    assert.equal(noModelsProbe.needsBillableProbeConfirmation, true);

    forceMode = 'ok';
    const confirmedProbe = await testAndDiscoverProvider({
      providerId: 'custom',
      apiKey: rawSecret,
      customBaseUrl: baseUrl,
      preferredModelId: 'custom-llama-4-maverick',
      allowBillableProbe: true,
    });
    assert.equal(confirmedProbe.ok, true);

    // 8. Disconnect & verify cleared state
    const disconnected = disconnectProviderCredential({
      scopeId,
      userId: null,
      providerId: 'custom',
    });
    assert.equal(disconnected.status, 'not_connected');
    assert.equal(disconnected.configured, false);
    assert.equal(disconnected.verified, false);

    // 9. Verify xAI Grok adapter & temperature=0 multi-message payload
    const xaiExec = await executeTextGeneration({
      scopeId,
      userId: null,
      providerId: 'xai',
      modelId: 'grok-3-latest',
      overrideKey: 'xai-mock-secret-key-123456',
      messages: [
        { role: 'system', content: 'You are Grok.' },
        { role: 'user', content: 'Say hi' },
      ],
      temperature: 0,
      baseUrlOverrideForTest: baseUrl,
    });
    assert.equal(xaiExec.providerId, 'xai');
    assert.equal(xaiExec.text, 'Echo from grok-3-latest');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
