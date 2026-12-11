import type { Conversation } from '../../shared/types';

export function encodeSharePayload(conv: Conversation): string {
  const minimal = {
    title: conv.title,
    providerId: conv.providerId,
    modelId: conv.modelId,
    createdAt: conv.createdAt,
    messages: conv.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      modelId: m.modelId,
      createdAt: m.createdAt,
    })),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(minimal));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeSharePayload(encoded: string): Conversation | null {
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const binary = atob(normalized + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const jsonStr = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(jsonStr) as Partial<Conversation>;
    if (!parsed || !Array.isArray(parsed.messages)) return null;
    return {
      id: parsed.id || 'shared-chat',
      title: parsed.title || 'Shared Conversation',
      providerId: parsed.providerId || 'gemini',
      modelId: parsed.modelId || 'gemini-2.5-flash',
      messages: parsed.messages,
      createdAt: parsed.createdAt || new Date().toISOString(),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
