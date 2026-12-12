import { ProviderFriendlyError, toFriendlyNetworkError } from './types';

function mapAspectRatioToFalSize(aspectRatio?: string, size?: string): string {
  if (aspectRatio === '16:9' || size === '1792x1024') return 'landscape_16_9';
  if (aspectRatio === '9:16' || size === '1024x1792') return 'portrait_16_9';
  if (aspectRatio === '4:3') return 'landscape_4_3';
  if (aspectRatio === '3:4') return 'portrait_4_3';
  return 'square_hd';
}

function mapAspectRatioToString(aspectRatio?: string, size?: string): string {
  if (aspectRatio) return aspectRatio;
  if (size === '1792x1024') return '16:9';
  if (size === '1024x1792') return '9:16';
  return '1:1';
}

async function fetchImageUrlAsDataUrl(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    return url;
  }
  const contentType = res.headers.get('content-type') || 'image/png';
  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${contentType};base64,${buf.toString('base64')}`;
}

export async function generateFalImage(opts: {
  apiKey: string;
  modelId?: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  size?: string;
  referenceImageUrl?: string;
}): Promise<{ dataUrl: string; modelId: string }> {
  const base = (process.env.FAL_API_BASE || 'https://queue.fal.run').replace(/\/+$/, '');
  const modelId = (opts.modelId || 'fal-ai/flux/schnell').trim();
  const payload: Record<string, unknown> = {
    prompt: opts.prompt,
    image_size: mapAspectRatioToFalSize(opts.aspectRatio, opts.size),
    num_images: 1,
  };
  if (opts.negativePrompt?.trim()) {
    payload.negative_prompt = opts.negativePrompt.trim();
  }
  if (opts.referenceImageUrl?.trim() && modelId.includes('flux/dev')) {
    payload.image_url = opts.referenceImageUrl.trim();
  }

  let submitRes: Response;
  try {
    submitRes = await fetch(`${base}/${modelId}`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw toFriendlyNetworkError('openrouter');
  }

  if (submitRes.status === 401 || submitRes.status === 403) {
    throw new ProviderFriendlyError('fal.ai API key was rejected. Check it in Settings.', {
      code: 'FAL_AUTH_FAILED',
      statusCode: 401,
    });
  }
  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    throw new ProviderFriendlyError(
      `fal.ai image request failed (${submitRes.status}): ${errText.slice(0, 180)}`,
      { code: 'IMAGE_GEN_FAILED', statusCode: 502 }
    );
  }

  const submitData = (await submitRes.json()) as {
    request_id?: string;
    status_url?: string;
    response_url?: string;
    images?: Array<{ url?: string }>;
  };

  if (submitData.images?.[0]?.url) {
    return { dataUrl: await fetchImageUrlAsDataUrl(submitData.images[0].url), modelId };
  }

  const requestId = submitData.request_id;
  if (!requestId) {
    throw new ProviderFriendlyError('fal.ai did not return an image or queue ID.', {
      code: 'IMAGE_GEN_FAILED',
      statusCode: 502,
    });
  }

  const statusUrl =
    submitData.status_url || `${base}/${modelId}/requests/${requestId}/status`;
  const responseUrl =
    submitData.response_url || `${base}/${modelId}/requests/${requestId}`;

  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const stRes = await fetch(statusUrl, {
      headers: { Authorization: `Key ${opts.apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!stRes.ok) continue;
    const stJson = (await stRes.json()) as {
      status?: string;
      images?: Array<{ url?: string }>;
      error?: string;
    };
    if (stJson.status === 'COMPLETED') {
      if (stJson.images?.[0]?.url) {
        return { dataUrl: await fetchImageUrlAsDataUrl(stJson.images[0].url), modelId };
      }
      const resFetch = await fetch(responseUrl, {
        headers: { Authorization: `Key ${opts.apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (resFetch.ok) {
        const resJson = (await resFetch.json()) as {
          images?: Array<{ url?: string }>;
          output?: { images?: Array<{ url?: string }> };
        };
        const imgUrl = resJson.images?.[0]?.url || resJson.output?.images?.[0]?.url;
        if (imgUrl) {
          return { dataUrl: await fetchImageUrlAsDataUrl(imgUrl), modelId };
        }
      }
      break;
    }
    if (stJson.status === 'FAILED') {
      throw new ProviderFriendlyError(stJson.error || 'fal.ai image generation failed.', {
        code: 'IMAGE_GEN_FAILED',
        statusCode: 502,
      });
    }
  }

  throw new ProviderFriendlyError('fal.ai image generation timed out.', {
    code: 'IMAGE_TIMEOUT',
    statusCode: 504,
  });
}

export async function generateReplicateImage(opts: {
  apiKey: string;
  modelId?: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  size?: string;
}): Promise<{ dataUrl: string; modelId: string }> {
  const base = (process.env.REPLICATE_API_BASE || 'https://api.replicate.com/v1').replace(/\/+$/, '');
  const modelId = (opts.modelId || 'black-forest-labs/flux-schnell').trim();
  const [owner, name] = modelId.split('/');
  if (!owner || !name) {
    throw new ProviderFriendlyError('Invalid Replicate model ID.', {
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  }

  const input: Record<string, unknown> = {
    prompt: opts.prompt,
    aspect_ratio: mapAspectRatioToString(opts.aspectRatio, opts.size),
  };
  if (opts.negativePrompt?.trim()) {
    input.negative_prompt = opts.negativePrompt.trim();
  }

  let res: Response;
  try {
    res = await fetch(`${base}/models/${owner}/${name}/predictions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
        Prefer: 'wait=60',
      },
      body: JSON.stringify({ input }),
      signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new ProviderFriendlyError('Network error contacting Replicate.', {
      code: 'NETWORK_ERROR',
      statusCode: 502,
    });
  }

  if (res.status === 401 || res.status === 403) {
    throw new ProviderFriendlyError('Replicate API token was rejected.', {
      code: 'REPLICATE_AUTH_FAILED',
      statusCode: 401,
    });
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new ProviderFriendlyError(
      `Replicate image generation failed (${res.status}): ${errText.slice(0, 180)}`,
      { code: 'IMAGE_GEN_FAILED', statusCode: 502 }
    );
  }

  let pred = (await res.json()) as {
    id?: string;
    status?: string;
    output?: unknown;
    error?: string;
    urls?: { get?: string };
  };

  for (let i = 0; i < 30 && pred.status && (pred.status === 'starting' || pred.status === 'processing'); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const pollUrl = pred.urls?.get || `${base}/predictions/${pred.id}`;
    const pollRes = await fetch(pollUrl, {
      headers: { Authorization: `Bearer ${opts.apiKey}` },
      signal: AbortSignal.timeout(12_000),
    });
    if (!pollRes.ok) continue;
    pred = (await pollRes.json()) as typeof pred;
  }

  if (pred.status === 'failed' || pred.status === 'canceled') {
    throw new ProviderFriendlyError(pred.error || 'Replicate prediction failed.', {
      code: 'IMAGE_GEN_FAILED',
      statusCode: 502,
    });
  }

  const outUrl = Array.isArray(pred.output)
    ? String(pred.output[0] || '')
    : typeof pred.output === 'string'
    ? pred.output
    : '';

  if (!outUrl) {
    throw new ProviderFriendlyError('Replicate did not return an output image.', {
      code: 'IMAGE_GEN_EMPTY',
      statusCode: 502,
    });
  }

  return { dataUrl: await fetchImageUrlAsDataUrl(outUrl), modelId };
}

export async function generateStabilityImage(opts: {
  apiKey: string;
  modelId?: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  size?: string;
}): Promise<{ dataUrl: string; modelId: string }> {
  const base = (process.env.STABILITY_API_BASE || 'https://api.stability.ai').replace(/\/+$/, '');
  const modelId = (opts.modelId || 'stable-image-core').trim();
  const route =
    modelId === 'stable-image-ultra'
      ? 'ultra'
      : modelId.startsWith('sd3')
      ? 'sd3'
      : 'core';

  const form = new FormData();
  form.append('prompt', opts.prompt);
  form.append('output_format', 'png');
  form.append('aspect_ratio', mapAspectRatioToString(opts.aspectRatio, opts.size));
  if (opts.negativePrompt?.trim()) {
    form.append('negative_prompt', opts.negativePrompt.trim());
  }
  if (route === 'sd3') {
    form.append('model', modelId);
  }

  let res: Response;
  try {
    res = await fetch(`${base}/v2beta/stable-image/generate/${route}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        Accept: 'application/json',
      },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new ProviderFriendlyError('Network error contacting Stability AI.', {
      code: 'NETWORK_ERROR',
      statusCode: 502,
    });
  }

  if (res.status === 401 || res.status === 403) {
    throw new ProviderFriendlyError('Stability AI API key was rejected.', {
      code: 'STABILITY_AUTH_FAILED',
      statusCode: 401,
    });
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new ProviderFriendlyError(
      `Stability AI generation failed (${res.status}): ${errText.slice(0, 180)}`,
      { code: 'IMAGE_GEN_FAILED', statusCode: 502 }
    );
  }

  const json = (await res.json()) as { image?: string };
  if (!json.image) {
    throw new ProviderFriendlyError('Stability AI returned an empty image payload.', {
      code: 'IMAGE_GEN_EMPTY',
      statusCode: 502,
    });
  }

  return { dataUrl: `data:image/png;base64,${json.image}`, modelId };
}
