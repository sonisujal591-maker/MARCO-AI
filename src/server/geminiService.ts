import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { AiStatusSnapshot, AiToolConfig, ApiConnectionStatus } from '../shared/types';
import { buildPromptFromToolInputs, modelSupportsImageOutput } from '../shared/tools';
import { ProviderEngineError, parseAndMapProviderError } from './providerErrorHandler';

export class GeminiServiceError extends Error {
  statusCode: number;
  httpStatus: number;
  code: string;
  providerId = 'gemini' as const;
  providerName = 'Google Gemini';
  connectionState: string;
  reason: string;
  suggestedSolution: string;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    extra?: {
      httpStatus?: number;
      connectionState?: string;
      reason?: string;
      suggestedSolution?: string;
    }
  ) {
    super(message);
    this.statusCode = statusCode;
    this.httpStatus = extra?.httpStatus ?? statusCode;
    this.code = code;
    this.connectionState = extra?.connectionState ?? 'PROVIDER_UNAVAILABLE';
    this.reason = extra?.reason ?? message;
    this.suggestedSolution =
      extra?.suggestedSolution ?? 'Verify your Google Gemini API key and billing settings.';
  }
}

export const AI_MODEL_CONFIG = {
  defaultTextModel: 'gemini-2.5-flash',
  fastTextModel: 'gemini-2.5-flash',
  imageModel: 'gemini-3.1-flash-lite-image',
  requestTimeoutMs: 28000,
};

// User declined paid API key setup; paid image models stay gated unless explicitly enabled via env
const PAID_IMAGE_ENABLED = process.env.ENABLE_PAID_IMAGE_MODELS === 'true';

let probeState: {
  status: ApiConnectionStatus;
  lastTestedAt: string | null;
  lastError: string | null;
  totalRequests: number;
} = {
  status: 'not_configured',
  lastTestedAt: null,
  lastError: null,
  totalRequests: 0,
};

function hasApiKey(override?: string | null): boolean {
  const key = (override ?? process.env.GEMINI_API_KEY)?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function getClient(override?: string | null): GoogleGenAI {
  const key = (override ?? process.env.GEMINI_API_KEY)?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    probeState.status = 'not_configured';
    probeState.lastError = 'Google Gemini is not connected.';
    throw new GeminiServiceError(
      'Google Gemini is not connected. Connect a Gemini API key in API Manager.',
      503,
      'AI_NOT_CONFIGURED',
      {
        connectionState: 'DISCONNECTED',
        reason: 'No verified Google Gemini API key is connected.',
        suggestedSolution: 'Paste your Google Gemini API key in API Manager to connect.',
      }
    );
  }

  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new GeminiServiceError(
              'The Gemini API request timed out. Please try again with a shorter prompt.',
              408,
              'PROVIDER_TIMEOUT',
              {
                httpStatus: 408,
                connectionState: 'PROVIDER_UNAVAILABLE',
                reason: 'Gemini API request timed out.',
                suggestedSolution: 'Retry with a smaller document or higher timeout setting.',
              }
            )
          );
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function resolveTextModel(requested?: string): string {
  const trimmed = (requested || '').trim();
  if (trimmed && !/-image$/i.test(trimmed)) return trimmed;
  return AI_MODEL_CONFIG.defaultTextModel;
}

function buildModelConfig(model: string, systemInstruction: string) {
  if (model === 'gemini-4-hydrogen') {
    return {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    };
  }
  return { systemInstruction };
}

export function getAiStatusSnapshot(activeTextModel?: string): AiStatusSnapshot {
  const configured = hasApiKey();
  const status: ApiConnectionStatus = !configured
    ? 'not_configured'
    : probeState.lastTestedAt
      ? probeState.status
      : 'connection_error';

  return {
    status,
    provider: 'Google Gemini API (@google/genai)',
    textModel: resolveTextModel(activeTextModel),
    imageModel: AI_MODEL_CONFIG.imageModel,
    paidImageEnabled: PAID_IMAGE_ENABLED,
    totalRequests: probeState.totalRequests,
    lastTestedAt: probeState.lastTestedAt,
    lastError: !configured
      ? 'GEMINI_API_KEY is not configured.'
      : probeState.lastTestedAt
        ? probeState.lastError
        : 'Connection has not been verified yet. Click Test Connection.',
  };
}

export async function testGeminiConnection(modelOverride?: string): Promise<{
  status: ApiConnectionStatus;
  latencyMs: number;
  model: string;
  message: string;
}> {
  const model = resolveTextModel(modelOverride);
  const start = Date.now();

  if (!hasApiKey()) {
    probeState = {
      ...probeState,
      status: 'not_configured',
      lastTestedAt: new Date().toISOString(),
      lastError: 'GEMINI_API_KEY is missing.',
    };
    return {
      status: 'not_configured',
      latencyMs: Date.now() - start,
      model,
      message: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    };
  }

  try {
    const ai = getClient();
    probeState.totalRequests += 1;
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: 'Reply with OK.',
        config: buildModelConfig(model, 'Reply concisely with OK.'),
      }),
      12000
    );

    const reply = (response.text ?? '').trim();
    if (!reply) {
      throw new GeminiServiceError('Gemini returned an empty health response.', 502, 'AI_EMPTY_RESPONSE');
    }

    probeState.status = 'connected';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = null;

    return {
      status: 'connected',
      latencyMs: Date.now() - start,
      model,
      message: `Verified live response from ${model}.`,
    };
  } catch (err) {
    const mapped = err instanceof GeminiServiceError ? err : mapGeminiError(err);
    probeState.status = mapped.code === 'AI_NOT_CONFIGURED' ? 'not_configured' : 'connection_error';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = mapped.message;

    return {
      status: probeState.status,
      latencyMs: Date.now() - start,
      model,
      message: mapped.message,
    };
  }
}

export async function runToolTextGeneration(params: {
  tool: AiToolConfig;
  inputs: Record<string, string | boolean>;
  modelOverride?: string;
}): Promise<{ text: string; modelUsed: string }> {
  const ai = getClient();
  const model = resolveTextModel(params.modelOverride);
  const prompt = buildPromptFromToolInputs(params.tool, params.inputs);

  probeState.totalRequests += 1;
  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: prompt,
        config: buildModelConfig(model, params.tool.systemInstruction),
      }),
      AI_MODEL_CONFIG.requestTimeoutMs
    );

    const text = (response.text ?? '').trim();
    if (!text) {
      throw new GeminiServiceError(
        'Gemini returned an empty response. Please refine your prompt and retry.',
        502,
        'AI_EMPTY_RESPONSE'
      );
    }

    probeState.status = 'connected';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = null;
    return { text, modelUsed: model };
  } catch (err) {
    const mapped = err instanceof GeminiServiceError ? err : mapGeminiError(err);
    probeState.status = mapped.code === 'AI_NOT_CONFIGURED' ? 'not_configured' : 'connection_error';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = mapped.message;
    throw mapped;
  }
}

export async function runPdfSummarization(params: {
  tool: AiToolConfig;
  inputs: Record<string, string | boolean>;
  pdfBase64: string;
  fileName: string;
  modelOverride?: string;
  apiKeyOverride?: string | null;
}): Promise<{ text: string; modelUsed: string }> {
  const ai = getClient(params.apiKeyOverride);
  const model = resolveTextModel(params.modelOverride);

  const instructionText = [
    `Document Name: ${params.fileName}`,
    `Summary Format: ${String(params.inputs.summaryFormat || 'Structured Brief')}`,
    params.inputs.focus ? `Focus Instructions: ${String(params.inputs.focus)}` : '',
    'Summarize only facts present in the attached PDF document.',
  ]
    .filter(Boolean)
    .join('\n');

  probeState.totalRequests += 1;
  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: params.pdfBase64,
              },
            },
            { text: instructionText },
          ],
        },
        config: buildModelConfig(model, params.tool.systemInstruction),
      }),
      AI_MODEL_CONFIG.requestTimeoutMs
    );

    const text = (response.text ?? '').trim();
    if (!text) {
      throw new GeminiServiceError(
        'Could not extract readable text from this PDF.',
        502,
        'AI_EMPTY_RESPONSE'
      );
    }

    probeState.status = 'connected';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = null;
    return { text, modelUsed: model };
  } catch (err) {
    const mapped = err instanceof GeminiServiceError ? err : mapGeminiError(err);
    probeState.status = mapped.code === 'AI_NOT_CONFIGURED' ? 'not_configured' : 'connection_error';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = mapped.message;
    throw mapped;
  }
}

export async function streamChatResponse(params: {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  modelOverride?: string;
  onChunk: (chunkText: string) => void;
}): Promise<{ fullText: string; modelUsed: string }> {
  const ai = getClient();
  const model = resolveTextModel(params.modelOverride);

  const contents = params.messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  probeState.totalRequests += 1;
  try {
    const stream = await withTimeout(
      ai.models.generateContentStream({
        model,
        contents,
        config: buildModelConfig(
          model,
          'You are Cairn AI Assistant. Give clear, accurate, well-formatted Markdown answers with concise explanations and runnable code blocks when asked.'
        ),
      }),
      AI_MODEL_CONFIG.requestTimeoutMs
    );

    let fullText = '';
    for await (const chunk of stream) {
      const piece = chunk.text ?? '';
      if (piece) {
        fullText += piece;
        params.onChunk(piece);
      }
    }

    if (!fullText.trim()) {
      throw new GeminiServiceError('Gemini returned an empty chat response.', 502, 'AI_EMPTY_RESPONSE');
    }

    probeState.status = 'connected';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = null;
    return { fullText, modelUsed: model };
  } catch (err) {
    const mapped = err instanceof GeminiServiceError ? err : mapGeminiError(err);
    probeState.status = mapped.code === 'AI_NOT_CONFIGURED' ? 'not_configured' : 'connection_error';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = mapped.message;
    throw mapped;
  }
}

export async function runImageGeneration(params: {
  prompt: string;
  model: string;
  aspectRatio: string;
  stylePreset: string;
  apiKeyOverride?: string | null;
}): Promise<{ imageDataUrl: string; caption?: string; modelUsed: string }> {
  if (!modelSupportsImageOutput(params.model)) {
    throw new GeminiServiceError(
      `Model "${params.model}" only produces text output. Select an image-capable model such as ${AI_MODEL_CONFIG.imageModel}.`,
      400,
      'IMAGE_MODEL_UNSUPPORTED'
    );
  }

  if (!PAID_IMAGE_ENABLED) {
    throw new GeminiServiceError(
      'Image generation requires a billing-enabled Gemini API key. Paid API key setup is currently disabled; configure a paid key and set ENABLE_PAID_IMAGE_MODELS=true to enable image output.',
      403,
      'PAID_KEY_REQUIRED'
    );
  }

  const ai = getClient(params.apiKeyOverride);
  probeState.totalRequests += 1;

  try {
    const composedPrompt = `${params.stylePreset}: ${params.prompt}`;
    const response = await withTimeout(
      ai.models.generateContent({
        model: params.model,
        contents: { parts: [{ text: composedPrompt }] },
        config: {
          imageConfig: {
            aspectRatio: params.aspectRatio,
          },
        },
      }),
      AI_MODEL_CONFIG.requestTimeoutMs
    );

    let imageDataUrl = '';
    let caption = '';
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType ?? 'image/png';
        imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
      } else if (part.text) {
        caption += part.text;
      }
    }

    if (!imageDataUrl) {
      throw new GeminiServiceError(
        'The image model did not return image bytes for this prompt.',
        502,
        'AI_EMPTY_IMAGE'
      );
    }

    probeState.status = 'connected';
    probeState.lastTestedAt = new Date().toISOString();
    probeState.lastError = null;

    return {
      imageDataUrl,
      caption: caption.trim() || undefined,
      modelUsed: params.model,
    };
  } catch (err) {
    const mapped = err instanceof GeminiServiceError ? err : mapGeminiError(err);
    throw mapped;
  }
}

function mapGeminiError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) return err;
  if (err instanceof ProviderEngineError) {
    return new GeminiServiceError(err.message, err.statusCode, err.code, {
      httpStatus: err.httpStatus,
      connectionState: err.connectionState,
      reason: err.reason,
      suggestedSolution: err.suggestedSolution,
    });
  }
  const status = (err as { status?: number })?.status ?? 502;
  const message = (err as { message?: string })?.message ?? '';
  const mapped = parseAndMapProviderError({
    providerId: 'gemini',
    httpStatus: status,
    rawBody: message,
  });
  return new GeminiServiceError(mapped.message, mapped.statusCode, mapped.code, {
    httpStatus: mapped.httpStatus,
    connectionState: mapped.connectionState,
    reason: mapped.reason,
    suggestedSolution: mapped.suggestedSolution,
  });
}
