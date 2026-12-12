import { getDbCredentialRow, resolveDecryptedProviderKey } from './providerRegistry';

export async function getProvidersStatus(userId) {
  const providerIds = ['gemini', 'groq', 'openai', 'anthropic'];
  const results = [];

  for (const provider of providerIds) {
    const row = userId ? getDbCredentialRow(userId, provider) : undefined;

    if (!row) {
      results.push({
        provider,
        configured: false,
        ok: false,
        error: null,
      });
      continue;
    }

    if (row.status === 'connected') {
      results.push({
        provider,
        configured: true,
        ok: true,
        error: null,
      });
    } else if (row.status === 'disconnected') {
      results.push({
        provider,
        configured: false,
        ok: false,
        error: 'Disconnected',
      });
    } else {
      results.push({
        provider,
        configured: true,
        ok: false,
        error: row.last_error || 'Verification failed',
      });
    }
  }

  return results;
}

export async function handleApiChat(reqBody, res, userId) {
  const { provider, providerId, model, modelId, messages } = reqBody || {};
  const prov = String(provider || providerId || '').toLowerCase();
  const mdl = String(model || modelId || '').trim();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  if (!prov || !['gemini', 'groq', 'openai', 'anthropic'].includes(prov)) {
    sendEvent('error', {
      message: 'Unsupported or missing AI provider.',
      code: 'VALIDATION_ERROR',
      providerId: prov || 'unknown',
    });
    if (!res.writableEnded) res.end();
    return;
  }

  if (!mdl) {
    sendEvent('error', {
      message: 'No AI model selected. Connect an API key and select a model in Settings.',
      code: 'MODEL_REQUIRED',
      providerId: prov,
    });
    if (!res.writableEnded) res.end();
    return;
  }

  const row = userId ? getDbCredentialRow(userId, prov) : undefined;
  const apiKey = userId ? resolveDecryptedProviderKey(userId, prov) : null;

  if (!row || !apiKey) {
    sendEvent('error', {
      message:
        row?.status === 'disconnected'
          ? `Provider ${prov} is disconnected. Reconnect it in Settings.`
          : row?.status === 'error'
          ? row.last_error || `Provider ${prov} key failed verification.`
          : `Provider ${prov} is not connected. Add your API key in Settings.`,
      code: row?.status === 'disconnected' ? 'PROVIDER_DISCONNECTED' : 'PROVIDER_NOT_CONFIGURED',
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
