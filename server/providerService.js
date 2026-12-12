import { PROVIDER_MODELS } from './models.config.js';

export async function getProvidersStatus() {
  const providerIds = ['gemini', 'groq', 'openai', 'anthropic'];
  const results = [];

  for (const provider of providerIds) {
    const envKeyName = `${provider.toUpperCase()}_API_KEY`;
    const apiKey = (process.env[envKeyName] || '').trim();

    if (!apiKey) {
      results.push({
        provider,
        configured: false,
        ok: false,
        error: null,
      });
      continue;
    }

    const model = PROVIDER_MODELS[provider];
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      let res;

      if (provider === 'gemini') {
        res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'x-goog-api-key': apiKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
              generationConfig: { maxOutputTokens: 5 },
            }),
            signal: controller.signal,
          }
        );
      } else if (provider === 'groq') {
        res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 5,
          }),
          signal: controller.signal,
        });
      } else if (provider === 'openai') {
        res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 5,
          }),
          signal: controller.signal,
        });
      } else if (provider === 'anthropic') {
        res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            max_tokens: 5,
            messages: [{ role: 'user', content: 'hi' }],
          }),
          signal: controller.signal,
        });
      }

      clearTimeout(timeout);

      if (!res) {
        results.push({ provider, configured: true, ok: false, error: 'Provider not responding' });
        continue;
      }

      if (res.ok) {
        results.push({ provider, configured: true, ok: true, error: null });
        continue;
      }

      const status = res.status;
      let errorMsg = 'Unknown error, check server logs';
      if (status === 401) errorMsg = 'Invalid API key';
      else if (status === 403) errorMsg = 'Key lacks permission';
      else if (status === 404) errorMsg = 'Model not found';
      else if (status === 429) errorMsg = 'Quota or rate limit reached';

      console.error(`[provider_status_error] provider=${provider} errorType=${status}`);
      results.push({ provider, configured: true, ok: false, error: errorMsg });
    } catch {
      console.error(`[provider_status_error] provider=${provider} errorType=timeout_or_network`);
      results.push({ provider, configured: true, ok: false, error: 'Provider not responding' });
    }
  }

  return results;
}

export async function handleApiChat(reqBody, res) {
  const { provider, providerId, model, modelId, messages } = reqBody || {};
  const prov = (provider || providerId || 'openai').toLowerCase();
  const mdl = model || modelId || PROVIDER_MODELS[prov] || 'gpt-4o-mini';
  const envKeyName = `${prov.toUpperCase()}_API_KEY`;
  const apiKey = (process.env[envKeyName] || '').trim();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  if (!apiKey) {
    sendEvent('error', {
      message: `Provider ${prov} is not configured (missing API key in environment variables).`,
      code: 'PROVIDER_NOT_CONFIGURED',
      providerId: prov,
    });
    if (!res.writableEnded) res.end();
    return;
  }

  try {
    if (prov === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:streamGenerateContent?alt=sse`;
      const upstream = await fetch(url, {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: (messages || []).map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
        }),
      });

      if (!upstream.ok) {
        const errBody = await upstream.text();
        throw new Error(errBody || `Gemini error ${upstream.status}`);
      }

      if (upstream.body) {
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          try {
            const lines = text.split('\n');
            for (const line of lines) {
              if (line.startsWith('data:')) {
                const jsonStr = line.slice(5).trim();
                if (jsonStr) {
                  const parsed = JSON.parse(jsonStr);
                  const chunkText = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
                  if (chunkText) {
                    sendEvent('token', { text: chunkText });
                  }
                }
              }
            }
          } catch {
            res.write(text);
          }
        }
      }
    } else if (prov === 'groq' || prov === 'openai') {
      const baseUrl = prov === 'groq' ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1';
      const upstream = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: mdl,
          messages: (messages || []).map((m) => ({ role: m.role, content: m.content })),
          stream: true,
          stream_options: { include_usage: true },
        }),
      });

      if (!upstream.ok) {
        const errBody = await upstream.text();
        throw new Error(errBody || `${prov} error ${upstream.status}`);
      }

      if (upstream.body) {
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          const lines = text.split('\n');
          for (const line of lines) {
            if (line.startsWith('data:')) {
              const jsonStr = line.slice(5).trim();
              if (jsonStr === '[DONE]') continue;
              if (jsonStr) {
                try {
                  const parsed = JSON.parse(jsonStr);
                  const deltaText = parsed.choices?.[0]?.delta?.content;
                  if (deltaText) {
                    sendEvent('token', { text: deltaText });
                  }
                } catch {
                  // ignore
                }
              }
            }
          }
        }
      }
    } else if (prov === 'anthropic') {
      const sysMsg = (messages || []).find((m) => m.role === 'system')?.content;
      const chatMsgs = (messages || [])
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role, content: m.content }));

      const bodyPayload = {
        model: mdl,
        max_tokens: 2048,
        messages: chatMsgs,
        stream: true,
        ...(sysMsg ? { system: sysMsg } : {}),
      };

      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
      });

      if (!upstream.ok) {
        const errBody = await upstream.text();
        throw new Error(errBody || `Anthropic error ${upstream.status}`);
      }

      if (upstream.body) {
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          const lines = text.split('\n');
          for (const line of lines) {
            if (line.startsWith('data:')) {
              const jsonStr = line.slice(5).trim();
              if (jsonStr) {
                try {
                  const parsed = JSON.parse(jsonStr);
                  if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
                    sendEvent('token', { text: parsed.delta.text });
                  }
                } catch {
                  // ignore
                }
              }
            }
          }
        }
      }
    }

    sendEvent('done', { model: mdl, providerId: prov });
  } catch (err) {
    console.error(`[chat_error] provider=${prov} errorType=${err instanceof Error ? err.message : 'unknown'}`);
    sendEvent('error', {
      message: err instanceof Error ? err.message : 'Provider request failed',
      code: 'CHAT_FAILED',
      providerId: prov,
    });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
}
