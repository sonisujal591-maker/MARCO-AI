import crypto from 'node:crypto';
import { getMarcoDb } from './db';
import { ProviderFriendlyError } from './adapters/types';
import {
  refundReservedCredits,
  reserveCreditsIdempotent,
  resolveCreditsRequired,
  settleReservedCredits,
} from './creditService';
import { getDbCredentialRow, resolveDecryptedProviderKey } from './providerRegistry';

export interface VideoGenRequest {
  prompt: string;
  negativePrompt?: string;
  modelId: string;
  providerId?: 'fal_ai' | 'replicate';
  imageUrl?: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  duration?: '5' | '10';
  resolution?: '720p' | '1080p';
  byokKey?: string;
  requestId?: string;
}

export interface VideoRecord {
  id: string;
  userId: string;
  prompt: string;
  negativePrompt?: string;
  modelId: string;
  videoUrl: string;
  imageUrl?: string;
  aspectRatio?: string;
  duration?: string;
  createdAt: string;
}

function resolveVideoProvider(
  modelId: string,
  explicit?: 'fal_ai' | 'replicate'
): 'fal_ai' | 'replicate' | null {
  if (explicit) return explicit;
  if (modelId.startsWith('fal-ai/')) return 'fal_ai';
  if (modelId.includes('/')) return 'replicate';
  return null;
}

async function runFalVideoGeneration(opts: {
  apiKey: string;
  modelId: string;
  prompt: string;
  negativePrompt?: string;
  imageUrl?: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  duration: '5' | '10';
  resolution: '720p' | '1080p';
}): Promise<{ videoUrl: string; effectiveModelId: string }> {
  const base = (process.env.FAL_API_BASE || 'https://queue.fal.run').replace(/\/+$/, '');
  let endpointModel = opts.modelId || 'fal-ai/kling-video/v1.5/pro/text-to-video';

  if (opts.imageUrl && endpointModel.includes('kling-video') && endpointModel.includes('text-to-video')) {
    endpointModel = endpointModel.replace('text-to-video', 'image-to-video');
  }

  const submitPayload: Record<string, unknown> = {
    prompt: opts.prompt.trim(),
    aspect_ratio: opts.aspectRatio,
  };
  if (opts.negativePrompt?.trim()) {
    submitPayload.negative_prompt = opts.negativePrompt.trim();
  }
  if (opts.imageUrl?.trim()) {
    submitPayload.image_url = opts.imageUrl.trim();
  }
  if (endpointModel.includes('kling-video') || endpointModel.includes('wan') || endpointModel.includes('veo')) {
    submitPayload.duration = endpointModel.includes('kling-video') ? opts.duration : Number(opts.duration) || 5;
  }
  if (endpointModel.includes('wan') || endpointModel.includes('veo')) {
    submitPayload.resolution = opts.resolution;
  }

  let submitRes: Response;
  try {
    submitRes = await fetch(`${base}/${endpointModel}`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(submitPayload),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ProviderFriendlyError('Network error contacting fal.ai video queue.', {
      code: 'VIDEO_NETWORK_ERROR',
      statusCode: 502,
    });
  }

  if (submitRes.status === 401 || submitRes.status === 403) {
    throw new ProviderFriendlyError('fal.ai API key was rejected. Check Settings.', {
      code: 'FAL_AUTH_FAILED',
      statusCode: 401,
    });
  }

  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    throw new ProviderFriendlyError(
      `fal.ai submission failed (${submitRes.status}): ${errText.slice(0, 200)}`,
      { code: 'VIDEO_SUBMIT_FAILED', statusCode: 502 }
    );
  }

  const submitData = (await submitRes.json()) as {
    request_id?: string;
    status_url?: string;
    response_url?: string;
    video?: { url?: string };
    video_url?: string;
  };

  if (submitData.video?.url || submitData.video_url) {
    return {
      videoUrl: submitData.video?.url || submitData.video_url || '',
      effectiveModelId: endpointModel,
    };
  }

  const requestId = submitData.request_id;
  if (!requestId) {
    throw new ProviderFriendlyError('fal.ai did not return a request ID.', {
      code: 'VIDEO_QUEUE_FAILED',
      statusCode: 502,
    });
  }

  const statusUrl = submitData.status_url || `${base}/${endpointModel}/requests/${requestId}/status`;
  const responseUrl = submitData.response_url || `${base}/${endpointModel}/requests/${requestId}`;

  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise((r) => setTimeout(r, 3000));

    const statusRes = await fetch(statusUrl, {
      headers: {
        Authorization: `Key ${opts.apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (!statusRes.ok) continue;

    const statusData = (await statusRes.json()) as {
      status?: string;
      video?: { url?: string };
      video_url?: string;
      output?: { video?: { url?: string }; video_url?: string };
      error?: string;
    };

    if (statusData.status === 'COMPLETED') {
      let videoUrl =
        statusData.video?.url ||
        statusData.video_url ||
        statusData.output?.video?.url ||
        statusData.output?.video_url ||
        '';

      if (!videoUrl) {
        const resultRes = await fetch(responseUrl, {
          headers: {
            Authorization: `Key ${opts.apiKey}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(20_000),
        });
        if (resultRes.ok) {
          const resultData = (await resultRes.json()) as {
            video?: { url?: string };
            video_url?: string;
            output?: { video?: { url?: string }; video_url?: string };
          };
          videoUrl =
            resultData.video?.url ||
            resultData.video_url ||
            resultData.output?.video?.url ||
            resultData.output?.video_url ||
            '';
        }
      }

      if (videoUrl) {
        return { videoUrl, effectiveModelId: endpointModel };
      }
      break;
    }

    if (statusData.status === 'FAILED') {
      throw new ProviderFriendlyError(
        `Video generation failed: ${statusData.error || 'Unknown error from fal.ai'}`,
        { code: 'VIDEO_GEN_FAILED', statusCode: 500 }
      );
    }
  }

  throw new ProviderFriendlyError('Video generation timed out waiting for queue completion.', {
    code: 'VIDEO_TIMEOUT',
    statusCode: 504,
  });
}

async function runReplicateVideoGeneration(opts: {
  apiKey: string;
  modelId: string;
  prompt: string;
  negativePrompt?: string;
  imageUrl?: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
}): Promise<{ videoUrl: string; effectiveModelId: string }> {
  const base = (process.env.REPLICATE_API_BASE || 'https://api.replicate.com/v1').replace(/\/+$/, '');
  const [owner, name] = opts.modelId.split('/');
  if (!owner || !name) {
    throw new ProviderFriendlyError('Invalid Replicate video model ID.', {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  }

  const input: Record<string, unknown> = {
    prompt: opts.prompt.trim(),
    aspect_ratio: opts.aspectRatio,
  };
  if (opts.negativePrompt?.trim()) {
    input.negative_prompt = opts.negativePrompt.trim();
  }
  if (opts.imageUrl?.trim()) {
    if (opts.modelId.includes('minimax')) {
      input.first_frame_image = opts.imageUrl.trim();
    } else if (opts.modelId.includes('luma')) {
      input.start_image_url = opts.imageUrl.trim();
    } else {
      input.image = opts.imageUrl.trim();
    }
  }

  let createRes: Response;
  try {
    createRes = await fetch(`${base}/models/${owner}/${name}/predictions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
        Prefer: 'wait=5',
      },
      body: JSON.stringify({ input }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ProviderFriendlyError('Network error contacting Replicate video API.', {
      code: 'VIDEO_NETWORK_ERROR',
      statusCode: 502,
    });
  }

  if (createRes.status === 401 || createRes.status === 403) {
    throw new ProviderFriendlyError('Replicate API token was rejected. Check Settings.', {
      code: 'REPLICATE_AUTH_FAILED',
      statusCode: 401,
    });
  }

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new ProviderFriendlyError(
      `Replicate submission failed (${createRes.status}): ${errText.slice(0, 200)}`,
      { code: 'VIDEO_SUBMIT_FAILED', statusCode: 502 }
    );
  }

  let pred = (await createRes.json()) as {
    id?: string;
    status?: string;
    output?: unknown;
    error?: string;
    urls?: { get?: string };
  };

  for (let i = 0; i < 60 && pred.status && (pred.status === 'starting' || pred.status === 'processing'); i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const pollUrl = pred.urls?.get || `${base}/predictions/${pred.id}`;
    const pollRes = await fetch(pollUrl, {
      headers: { Authorization: `Bearer ${opts.apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!pollRes.ok) continue;
    pred = (await pollRes.json()) as typeof pred;
  }

  if (pred.status === 'failed' || pred.status === 'canceled') {
    throw new ProviderFriendlyError(pred.error || 'Replicate video generation failed.', {
      code: 'VIDEO_GEN_FAILED',
      statusCode: 502,
    });
  }

  const videoUrl = Array.isArray(pred.output)
    ? String(pred.output[0] || '')
    : typeof pred.output === 'string'
    ? pred.output
    : '';

  if (!videoUrl) {
    throw new ProviderFriendlyError('Replicate video prediction timed out or returned no video URL.', {
      code: 'VIDEO_TIMEOUT',
      statusCode: 504,
    });
  }

  return { videoUrl, effectiveModelId: opts.modelId };
}

export async function generateAiVideo(userId: string, reqBody: VideoGenRequest): Promise<VideoRecord> {
  const {
    prompt,
    negativePrompt,
    modelId,
    imageUrl,
    aspectRatio = '16:9',
    duration = '5',
    resolution = '720p',
    byokKey,
  } = reqBody;

  if (!prompt || !prompt.trim()) {
    throw new ProviderFriendlyError('Prompt is required for video generation.', {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  }

  if (!modelId || !modelId.trim()) {
    throw new ProviderFriendlyError(
      'Select a connected video model first. Add and connect fal.ai or Replicate in Settings.',
      { code: 'VIDEO_KEY_REQUIRED', statusCode: 400 }
    );
  }

  const providerId = resolveVideoProvider(modelId.trim(), reqBody.providerId);
  if (!providerId) {
    throw new ProviderFriendlyError(
      'Unknown video provider for the selected model. Connect fal.ai or Replicate in Settings.',
      { code: 'VIDEO_KEY_REQUIRED', statusCode: 400 }
    );
  }

  // Enforce user model enable/disable state if registered in catalog
  try {
    const db = getMarcoDb();
    const dbModel = db
      .prepare(
        'SELECT display_name, enabled FROM provider_models WHERE user_id = ? AND provider_id = ? AND raw_model_id = ?'
      )
      .get(userId, providerId, modelId) as { display_name: string; enabled: number } | undefined;
    if (dbModel && !dbModel.enabled) {
      throw new ProviderFriendlyError(
        `${dbModel.display_name} is currently disabled.`,
        { code: 'MODEL_DISABLED', statusCode: 400 }
      );
    }
  } catch (err) {
    if (err instanceof ProviderFriendlyError) throw err;
  }

  const apiKey = (byokKey || resolveDecryptedProviderKey(userId, providerId) || '').trim();
  if (!apiKey) {
    const dbCred = getDbCredentialRow(userId, providerId);
    if (dbCred?.status === 'disconnected') {
      throw new ProviderFriendlyError(
        `${providerId === 'replicate' ? 'Replicate' : 'fal.ai'} is disconnected. Reconnect it in Settings.`,
        { code: 'PROVIDER_DISCONNECTED', statusCode: 400 }
      );
    }
    throw new ProviderFriendlyError(
      providerId === 'replicate'
        ? 'Replicate API token is not connected. Add and connect Replicate in Settings.'
        : 'fal.ai API key is not connected. Add and connect fal.ai in Settings.',
      { code: 'VIDEO_KEY_REQUIRED', statusCode: 400 }
    );
  }

  const creditsRequired = resolveCreditsRequired({
    featureType: 'video',
    modelId,
    durationSec: duration,
  });
  const reserveKey = reqBody.requestId?.trim() || `vidreq-${crypto.randomUUID()}`;

  reserveCreditsIdempotent({
    userId,
    amount: creditsRequired,
    featureType: 'video',
    modelId,
    reserveKey,
    description: `Reserved ${creditsRequired} credits for video (${modelId}, ${duration}s)`,
  });

  let result: { videoUrl: string; effectiveModelId: string };
  try {
    result =
      providerId === 'replicate'
        ? await runReplicateVideoGeneration({
            apiKey,
            modelId,
            prompt,
            negativePrompt,
            imageUrl,
            aspectRatio,
          })
        : await runFalVideoGeneration({
            apiKey,
            modelId,
            prompt,
            negativePrompt,
            imageUrl,
            aspectRatio,
            duration,
            resolution,
          });
  } catch (err) {
    refundReservedCredits({
      userId,
      amount: creditsRequired,
      featureType: 'video',
      modelId,
      reserveKey,
      description: `Refunded ${creditsRequired} credits after failed video generation (${modelId})`,
    });
    throw err;
  }

  const recordId = `vid-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const record: VideoRecord = {
    id: recordId,
    userId,
    prompt: prompt.trim(),
    negativePrompt: negativePrompt?.trim(),
    modelId: result.effectiveModelId,
    videoUrl: result.videoUrl,
    imageUrl,
    aspectRatio,
    duration,
    createdAt: now,
  };

  const db = getMarcoDb();
  db.prepare(
    `INSERT INTO video_generations (id, user_id, prompt, negative_prompt, model_id, video_url, image_url, aspect_ratio, duration, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.id,
    record.userId,
    record.prompt,
    record.negativePrompt || null,
    record.modelId,
    record.videoUrl,
    record.imageUrl || null,
    record.aspectRatio || null,
    record.duration || null,
    record.createdAt
  );

  settleReservedCredits({
    userId,
    amount: creditsRequired,
    featureType: 'video',
    modelId: result.effectiveModelId,
    reserveKey,
    referenceId: record.id,
    description: `Video generated (${result.effectiveModelId}, ${duration}s) — ${creditsRequired} credits`,
  });

  return record;
}

export function listUserVideoHistory(userId: string): VideoRecord[] {
  const db = getMarcoDb();
  const rows = db
    .prepare(
      `SELECT id, user_id as userId, prompt, negative_prompt as negativePrompt, model_id as modelId, video_url as videoUrl, image_url as imageUrl, aspect_ratio as aspectRatio, duration, created_at as createdAt
       FROM video_generations WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
    )
    .all(userId) as VideoRecord[];
  return rows;
}

export function deleteVideoRecord(userId: string, id: string): boolean {
  const db = getMarcoDb();
  const info = db.prepare(`DELETE FROM video_generations WHERE id = ? AND user_id = ?`).run(id, userId);
  return info.changes > 0;
}
