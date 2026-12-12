import type { SearchSource } from '../shared/types';
import { resolveDecryptedProviderKey } from './providerRegistry';

function formatSearchContext(sources: SearchSource[]): string {
  if (sources.length === 0) return '';
  return [
    'Live web search results (cite relevant sources cleanly with markdown links when useful):',
    ...sources.map((s, idx) => `[${idx + 1}] ${s.title} (${s.url})\n${s.snippet}`),
  ].join('\n\n');
}

export async function runWebSearchStateless(opts: {
  userId?: string;
  query: string;
  searchKey?: string;
  searchProvider?: 'tavily' | 'brave';
}): Promise<{
  provider: 'tavily' | 'brave' | 'none';
  sources: SearchSource[];
  contextText: string;
}> {
  const cleanQuery = opts.query.trim().slice(0, 400);
  if (!cleanQuery) return { provider: 'none', sources: [], contextText: '' };

  const tavilyKey =
    (opts.searchProvider === 'tavily' && opts.searchKey?.trim()) ||
    (!opts.searchProvider && opts.searchKey?.trim().startsWith('tvly-') ? opts.searchKey.trim() : null) ||
    (opts.userId ? resolveDecryptedProviderKey(opts.userId, 'tavily') : null) ||
    null;

  const braveKey =
    (opts.searchProvider === 'brave' && opts.searchKey?.trim()) ||
    (!opts.searchProvider && opts.searchKey?.trim() && !opts.searchKey.trim().startsWith('tvly-')
      ? opts.searchKey.trim()
      : null) ||
    (opts.userId ? resolveDecryptedProviderKey(opts.userId, 'brave') : null) ||
    null;

  if (tavilyKey) {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: tavilyKey,
        query: cleanQuery,
        max_results: 5,
        include_answer: false,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
      };
      const sources: SearchSource[] = (data.results || [])
        .filter((r) => r.url)
        .slice(0, 5)
        .map((r) => ({
          title: (r.title || r.url || 'Source').slice(0, 160),
          url: r.url!,
          snippet: (r.content || '').slice(0, 280),
        }));
      return { provider: 'tavily', sources, contextText: formatSearchContext(sources) };
    }
  }

  if (braveKey) {
    const res = await fetch(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(cleanQuery)}&count=5`,
      {
        headers: {
          'X-Subscription-Token': braveKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(12_000),
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
      };
      const sources: SearchSource[] = (data.web?.results || [])
        .filter((r) => r.url)
        .slice(0, 5)
        .map((r) => ({
          title: (r.title || r.url || 'Source').slice(0, 160),
          url: r.url!,
          snippet: (r.description || '').slice(0, 280),
        }));
      return { provider: 'brave', sources, contextText: formatSearchContext(sources) };
    }
  }

  return { provider: 'none', sources: [], contextText: '' };
}

export async function fetchWeatherCardStateless(city: string, userId?: string, userApiKey?: string) {
  const key = userApiKey?.trim() || (userId ? resolveDecryptedProviderKey(userId, 'openweather') : null);
  if (!key) {
    throw new Error('OpenWeather API key is not connected in Settings.');
  }
  const res = await fetch(
    `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&units=metric&appid=${encodeURIComponent(
      key
    )}`,
    { signal: AbortSignal.timeout(10_000) }
  );
  if (!res.ok) {
    throw new Error('Could not retrieve weather for that location.');
  }
  const data = (await res.json()) as {
    name?: string;
    sys?: { country?: string };
    main?: { temp?: number; feels_like?: number; humidity?: number };
    weather?: Array<{ description?: string }>;
    wind?: { speed?: number };
  };
  return {
    location: [data.name, data.sys?.country].filter(Boolean).join(', '),
    tempC: Math.round(data.main?.temp ?? 0),
    feelsLikeC: Math.round(data.main?.feels_like ?? 0),
    humidity: data.main?.humidity ?? 0,
    windMps: data.wind?.speed ?? 0,
    condition: data.weather?.[0]?.description || 'Clear',
  };
}

export async function fetchPlacesCardStateless(query: string, userId?: string, userApiKey?: string) {
  const key = userApiKey?.trim() || (userId ? resolveDecryptedProviderKey(userId, 'google_places') : null);
  if (!key) {
    throw new Error('Google Places API key is not connected in Settings.');
  }
  const res = await fetch(
    `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
      query
    )}&key=${encodeURIComponent(key)}`,
    { signal: AbortSignal.timeout(10_000) }
  );
  if (!res.ok) {
    throw new Error('Could not search places right now.');
  }
  const data = (await res.json()) as {
    results?: Array<{
      name?: string;
      formatted_address?: string;
      rating?: number;
      user_ratings_total?: number;
    }>;
  };
  return (data.results || []).slice(0, 5).map((p) => ({
    name: p.name || 'Place',
    address: p.formatted_address || '',
    rating: p.rating ?? null,
    reviews: p.user_ratings_total ?? null,
  }));
}
