import { getMarcoDb } from './db';
import { ProviderFriendlyError } from './adapters/types';

export interface VideoGenRequest {
  prompt: string;
  negativePrompt?: string;
  modelId: string;
  imageUrl?: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  duration?: '5' | '10';
  resolution?: '720p' | '1080p';
  byokKey?: string;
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

export async function generateAiVideo(userId: string, reqBody: VideoGenRequest): Promise<VideoRecord> {
  const {
    prompt,
    negativePrompt,
    modelId = 'fal-ai/kling-video/v1.5/pro/text-to-video',
    imageUrl,
    aspectRatio = '16:9',
    duration = '5',
    resolution = '720p',
    byokKey,
  } = reqBody;

  if (!prompt || !prompt.trim()) {
    throw new ProviderFriendlyError('Prompt is required for video generation.', {
      code: 'VALIDATION_ERROR',
      providerId: 'openrouter',
      statusCode: 400,
    });
  }

  const apiKey = (byokKey || process.env.FAL_API_KEY || '').trim();
  if (!apiKey) {
    throw new ProviderFriendlyError(
      'Fal.ai API key is not configured. Please add your FAL_API_KEY in server environment variables or Settings.',
      { code: 'FAL_KEY_REQUIRED', providerId: 'openrouter', statusCode: 400 }
    );
  }

  let endpointModel = modelId;
  if (imageUrl && !endpointModel.includes('image-to-video')) {
    if (endpointModel.includes('kling-video')) {
      endpointModel = 'fal-ai/kling-video/v1.5/pro/image-to-video';
    }
  }

  const submitPayload: Record<string, any> = {
    prompt: prompt.trim(),
    ...(negativePrompt ? { negative_prompt: negativePrompt.trim() } : {}),
    ...(imageUrl ? { image_url: imageUrl } : {}),
    aspect_ratio: aspectRatio,
    duration: Number(duration) || 5,
    resolution,
  };

  const submitRes = await fetch(`https://queue.fal.run/${endpointModel}`, {
    method: 'POST',
    headers: {
      Authorization: `Key ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(submitPayload),
    signal: AbortSignal.timeout(30_000),
  });

  if (!submitRes.ok) {
    const errText = await submitRes.text();
    throw new ProviderFriendlyError(`Fal.ai submission failed (${submitRes.status}): ${errText}`, {
      code: 'VIDEO_SUBMIT_FAILED',
      providerId: 'openrouter',
      statusCode: 502,
    });
  }

  const submitData = (await submitRes.json()) as { request_id?: string; status_url?: string };
  const requestId = submitData.request_id;
  const statusUrl = submitData.status_url || `https://queue.fal.run/${endpointModel}/requests/${requestId}`;

  if (!requestId) {
    throw new ProviderFriendlyError('Fal.ai did not return a request ID.', {
      code: 'VIDEO_QUEUE_FAILED',
      providerId: 'openrouter',
      statusCode: 502,
    });
  }

  let videoUrl = '';
  const maxAttempts = 60;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise((r) => setTimeout(r, 3000));

    const statusRes = await fetch(statusUrl, {
      headers: {
        Authorization: `Key ${apiKey}`,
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
      videoUrl =
        statusData.video?.url ||
        statusData.video_url ||
        statusData.output?.video?.url ||
        statusData.output?.video_url ||
        '';
      break;
    } else if (statusData.status === 'FAILED') {
      throw new ProviderFriendlyError(
        `Video generation failed: ${statusData.error || 'Unknown error from fal.ai'}`,
        { code: 'VIDEO_GEN_FAILED', providerId: 'openrouter', statusCode: 500 }
      );
    }
  }

  if (!videoUrl) {
    throw new ProviderFriendlyError('Video generation timed out waiting for queue completion.', {
      code: 'VIDEO_TIMEOUT',
      providerId: 'openrouter',
      statusCode: 504,
    });
  }

  const recordId = `vid-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const record: VideoRecord = {
    id: recordId,
    userId,
    prompt: prompt.trim(),
    negativePrompt: negativePrompt?.trim(),
    modelId: endpointModel,
    videoUrl,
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
