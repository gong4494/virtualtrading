import { ProviderError } from './types.js';

export async function fetchWithTimeout(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 8000);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    throw new ProviderError(`network error calling market data provider: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function getJson<T>(url: string, headers: Record<string, string>, timeoutMs = 8000): Promise<T> {
  const res = await fetchWithTimeout(url, { headers, timeoutMs });
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 300);
    throw new ProviderError(`provider HTTP ${res.status}: ${text}`, res.status);
  }
  return (await res.json()) as T;
}

/** Strip credentials from URLs before logging. */
export function redact(url: string): string {
  return url.replace(/(apiKey|apikey|key|secret)=[^&]+/gi, '$1=***');
}

/** Exponential backoff with jitter, capped. */
export function backoff(attempt: number, baseMs = 1000, maxMs = 60_000): number {
  const exp = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}
