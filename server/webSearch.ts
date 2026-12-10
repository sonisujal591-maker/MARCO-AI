import type { SearchSource } from '../shared/types';
import { resolveUserIntegrationKey } from './db';

async function runWebSearchWithKeys(
  keys: { tavily?: string | null; brave?: string | null },
  query: string
): Promise<{
  provider: 'tavily' | 'brave' | 'none';
  sources: SearchSource[];
}> {
  const cleanQuery = query.trim().slice(0, 400);
  if (!cleanQuery) return { provider: 'none', sources: [] };

  if (keys.tavily) {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: keys.tavily,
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
      return { provider: 'tavily', sources };
    }
  }

  if (keys.brave) {
    const res = await fetch(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(cleanQuery)}&count=5`,
      {
        headers: {
          'X-Subscription-Token': keys.brave,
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
      return { provider: 'brave', sources };
    }
  }

  return { provider: 'none', sources: [] };
}

export async function runWebSearchForUser(
  userId: string,
  query: string
): Promise<{
  provider: 'tavily' | 'brave' | 'none';
  sources: SearchSource[];
}> {
  return runWebSearchWithKeys(
    {
      tavily: resolveUserIntegrationKey(userId, 'tavily').apiKey,
      brave: resolveUserIntegrationKey(userId, 'brave').apiKey,
    },
    query
  );
}

export async function runWebSearchForGuest(query: string): Promise<{
  provider: 'tavily' | 'brave' | 'none';
  sources: SearchSource[];
}> {
  return runWebSearchWithKeys(
    {
      tavily: (process.env.TAVILY_API_KEY || '').trim() || null,
      brave: (process.env.BRAVE_API_KEY || '').trim() || null,
    },
    query
  );
}

export async function fetchWeatherCardForUser(userId: string, city: string) {
  const key = resolveUserIntegrationKey(userId, 'openweather').apiKey;
  if (!key) {
    throw new Error('OpenWeather API key is not configured in Settings.');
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

export async function fetchPlacesCardForUser(userId: string, query: string) {
  const key = resolveUserIntegrationKey(userId, 'google_places').apiKey;
  if (!key) {
    throw new Error('Google Places API key is not configured in Settings.');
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
