import type { MarketSnapshot } from '@myboon/shared/market-data';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { apiClientSessionHeaders } from '@/lib/api-client-session';
import type { TokenIdentity } from '@/lib/token-identity.core';

export type OrganicActivity = 'high' | 'medium' | 'low' | 'unknown';
export type VerificationState = 'verified' | 'unverified' | 'unknown';

type PriceOrigin = {
  priceSource: 'coingecko' | 'jupiter' | null;
  priceAsOf: string | null;
};

export interface SpotTokenSummary extends PriceOrigin {
  identity: TokenIdentity;
  usdPrice: number | null;
  momentumPct: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  market: { marketCapUsd: number | null; liquidityUsd: number | null; volume24hUsd: number | null };
  warnings: { verification: VerificationState; organicActivity: OrganicActivity; suspicious: true | null };
  updatedAt: string | null;
}

export interface SpotTokenListResponse { items: SpotTokenSummary[]; ranking: 'toptrending_1h'; asOf: string; partial: boolean }
export interface SpotTokenSearchResponse { query: string; items: SpotTokenSummary[]; asOf: string; partial: boolean }
export interface SpotPriceResponse { prices: (PriceOrigin & { mint: string; usdPrice: number | null; blockId: number | null })[]; asOf: string }

export class SpotApiError extends Error {
  constructor(readonly code: string, message: string, readonly retryable: boolean, readonly requestId: string | null = null) {
    super(message);
    this.name = 'SpotApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchWithTimeout(`${resolveApiBaseUrl()}${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...apiClientSessionHeaders(), ...init?.headers },
  });
  const payload = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    const envelope = payload && typeof payload === 'object' ? (payload as { error?: Record<string, unknown> }).error : null;
    throw new SpotApiError(
      typeof envelope?.code === 'string' ? envelope.code : `HTTP_${response.status}`,
      typeof envelope?.message === 'string' ? envelope.message : 'Spot data is unavailable.',
      envelope?.retryable === true || response.status >= 500,
      typeof envelope?.requestId === 'string' ? envelope.requestId : null,
    );
  }
  return payload as T;
}

function validObservation(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const day = new Date(`${match[1]}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === match[1];
}

async function snapshots(mints: readonly string[], signal?: AbortSignal) {
  const keys = Array.from(new Set(mints)).slice(0, 50);
  if (!keys.length) return new Map<string, MarketSnapshot>();
  const result = await request<{ items: MarketSnapshot[] }>('/market/snapshots?assets=' + encodeURIComponent(keys.join(',')), { signal });
  const prices = new Map<string, MarketSnapshot>();
  for (const row of result.items) {
    if (!row || !keys.includes(row.assetKey) || row.stale !== false || !validObservation(row.asOf)
      || row.priceUsd == null || !Number.isFinite(row.priceUsd) || row.priceUsd <= 0) continue;
    const previous = prices.get(row.assetKey);
    if (!previous || Date.parse(row.asOf) > Date.parse(previous.asOf)) prices.set(row.assetKey, row);
  }
  return prices;
}

type TokenReadOptions<T> = { signal?: AbortSignal; onBase?: (result: T) => void };

async function enrich<T extends SpotTokenListResponse | SpotTokenSearchResponse>(result: T, options?: TokenReadOptions<T>): Promise<T> {
  const signal = options?.signal;
  if (signal?.aborted) throw new SpotApiError('ABORTED', 'Spot request cancelled.', false);
  if (!Array.isArray(result?.items) || result.items.some(item => !item?.identity || typeof item.identity !== 'object'
    || (item.identity.mint != null && typeof item.identity.mint !== 'string')
    || (!item.identity.mint && !item.identity.key))) {
    throw new SpotApiError('INVALID_RESPONSE', 'Spot data is unavailable.', true);
  }
  const base = { ...result, items: result.items.map(item => {
    const usdPrice = item.usdPrice != null && Number.isFinite(item.usdPrice) && item.usdPrice >= 0 ? item.usdPrice : null;
    const time = validObservation(item.updatedAt) ? item.updatedAt : null;
    return { ...item, usdPrice, ...jupiter(usdPrice, time) };
  }) };
  options?.onBase?.(base);
  if (!base.items.length || signal?.aborted) return base;
  const prices = await snapshots(base.items.flatMap(item => item.identity.mint ? [item.identity.mint] : []), signal)
    .catch(() => new Map<string, MarketSnapshot>());
  if (!prices.size || signal?.aborted) return base;
  return { ...base, items: base.items.map(item => {
    const quote = item.identity.mint && prices.get(item.identity.mint);
    if (!quote || (item.priceAsOf && Date.parse(quote.asOf) < Date.parse(item.priceAsOf))) return item;
    return { ...item, usdPrice: quote.priceUsd, priceSource: 'coingecko' as const, priceAsOf: quote.asOf };
  }) };
}

function jupiter(price: number | null, asOf: string | null): PriceOrigin {
  return price == null ? { priceSource: null, priceAsOf: null } : { priceSource: 'jupiter', priceAsOf: asOf };
}

export async function fetchSpotTokens(limit = 30, options?: TokenReadOptions<SpotTokenListResponse>): Promise<SpotTokenListResponse> {
  return enrich(await request<SpotTokenListResponse>(`/swap/tokens?limit=${Math.min(50, Math.max(1, Math.floor(limit)))}`, { signal: options?.signal }), options);
}

export async function searchSpotTokens(query: string, options?: TokenReadOptions<SpotTokenSearchResponse>): Promise<SpotTokenSearchResponse> {
  return enrich(await request<SpotTokenSearchResponse>(`/swap/tokens/search?query=${encodeURIComponent(query.trim())}`, { signal: options?.signal }), options);
}

export async function fetchSpotPrices(mints: readonly string[]): Promise<SpotPriceResponse> {
  const unique = Array.from(new Set(mints)).slice(0, 50);
  if (unique.length === 0) return { prices: [], asOf: new Date().toISOString() };
  const shared = await snapshots(unique).catch(() => new Map<string, MarketSnapshot>());
  const missing = unique.filter(mint => !shared.has(mint));
  const fallback = missing.length ? await request<SpotPriceResponse>(`/swap/prices?ids=${encodeURIComponent(missing.join(','))}`)
    .catch(error => { if (!shared.size) throw error; return null; }) : null;
  const all = Array.from(shared.values());
  return {
    prices: [...all.map(row => ({ mint: row.assetKey, usdPrice: row.priceUsd, blockId: null,
      priceSource: 'coingecko' as const, priceAsOf: row.asOf })),
      ...(fallback?.prices.map(row => ({ ...row, ...jupiter(row.usdPrice, fallback.asOf) })) ?? [])],
    asOf: [...all.map(row => row.asOf), ...(fallback ? [fallback.asOf] : [])].sort()[0],
  };
}
