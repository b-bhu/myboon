import { asRecord, isRecord, toNumber } from '@myboon/shared/guards';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';

const assets = ['Bitcoin', 'Ethereum', 'Solana'];
const priceSlug = /^(bitcoin|ethereum|solana)-above-[a-z0-9-]+$/;
const minimumLead = 4 * 60 * 60 * 1000;
const maxRestores = 6;

async function read(path: string, signal: AbortSignal, timeoutMs?: number): Promise<unknown> {
  const response = await fetchWithTimeout(resolveApiBaseUrl() + path, { signal, timeoutMs });
  if (!response.ok) throw new Error('Polymarket unavailable');
  return response.json();
}

function asArray(raw: unknown): unknown[] {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function parseMarket(raw: unknown, now: number) {
  if (!isRecord(raw) || raw.active !== true || raw.closed !== false || raw.acceptingOrders !== true) return;
  const { slug, question, endDate } = raw;
  if (typeof slug !== 'string' || !priceSlug.test(slug) || typeof question !== 'string' || !question.trim()) return;
  const end = Date.parse(String(endDate));
  const volume = toNumber(raw.volumeNum ?? raw.volume);
  const liquidity = toNumber(raw.liquidityNum ?? raw.liquidity);
  if (!(end > now) || !volume || volume < 0 || !liquidity || liquidity < 0) return;
  const outcomes = asArray(raw.outcomes);
  const prices = asArray(raw.outcomePrices);
  if (outcomes.length !== 2 || prices.length !== 2) return;
  const tokenIds = asArray(raw.clobTokenIds);
  const yesIndex = outcomes.indexOf('Yes');
  const noIndex = outcomes.indexOf('No');
  const yes = toNumber(prices[yesIndex]);
  const no = toNumber(prices[noIndex]);
  if (!yes || yes <= 0 || yes >= 1 || !no || no <= 0 || no >= 1) return;
  return {
    id: 'polymarket:' + slug, slug, end, yes, no, volume,
    yesToken: tokenIds[yesIndex], noToken: tokenIds[noIndex],
    volume24h: toNumber(raw.volume24hr ?? raw.volume24h) ?? 0,
    label: question.replace(/^Will the price of (Bitcoin|Ethereum|Solana) be above /, '$1 above '),
  };
}

export type Prediction = NonNullable<ReturnType<typeof parseMarket>>;

function byInterest(a: Prediction, b: Prediction) {
  return b.volume24h - a.volume24h || b.volume - a.volume || a.slug.localeCompare(b.slug);
}

export async function loadPredictions(ids: readonly string[], signal: AbortSignal, get = read) {
  const now = Date.now();
  const results = await Promise.allSettled(assets.map(async asset => {
    // Search previews describe a whole event and only price its first threshold.
    // Read the nearest daily event with time left and use its individual markets.
    const search = await get('/polymarket/search?q=' + encodeURIComponent(asset + ' above'), signal);
    const event = asArray(asRecord(search)?.events).filter(isRecord)
      .filter(row => row.kind === 'prediction' && row.active === true && typeof row.id === 'string'
        && typeof row.title === 'string' && row.title.startsWith(asset + ' above ') && !row.title.includes(' ET?')
        && Date.parse(String(row.endDate)) >= now + minimumLead)
      .sort((a, b) => Date.parse(String(a.endDate)) - Date.parse(String(b.endDate)))[0];
    if (!event) return [];
    const detail = await get('/clob/gamma/events/' + encodeURIComponent(String(event.id)), signal);
    return asArray(asRecord(detail)?.markets)
      .map(raw => parseMarket(raw, now))
      .filter((row): row is Prediction => !!row && row.slug.startsWith(asset.toLowerCase() + '-'))
      .sort(byInterest);
  }));

  const rows = new Map<string, Prediction>();
  const saved = new Set(ids.filter(id => id.startsWith('polymarket:')));
  for (const result of results) {
    if (result.status !== 'fulfilled' || !result.value.length) continue;
    // Keep a range of assets and prefer contested thresholds over near-certainties.
    const best = result.value.find(row => row.yes >= 0.1 && row.yes <= 0.9) ?? result.value[0];
    rows.set(best.id, best);
    for (const row of result.value) if (saved.has(row.id)) rows.set(row.id, row);
  }

  // An older pin can still trade after the featured event or threshold changes.
  const missing = [...saved].filter(id => !rows.has(id))
    .map(id => id.slice('polymarket:'.length)).filter(slug => priceSlug.test(slug)).slice(0, maxRestores);
  if (!signal.aborted) await Promise.allSettled(missing.map(async slug => {
    const row = parseMarket(await get('/polymarket/markets/' + slug, signal), now);
    if (row?.slug === slug) rows.set(row.id, row);
  }));

  // One batch shares the detail screen's live midpoints. Skip orderbook reads
  // and keep the event's paired odds if either side of a quote is unavailable.
  const tokens = [...rows.values()].flatMap(({ yesToken, noToken }) =>
    typeof yesToken === 'string' && typeof noToken === 'string' && yesToken !== noToken
      && /^\d+$/.test(yesToken) && /^\d+$/.test(noToken) ? [yesToken, noToken] : []);
  if (!signal.aborted && tokens.length) {
    const path = '/polymarket/live-prices?tokenIds=' + encodeURIComponent(tokens.join(','));
    const live = await get(path, signal, 3000).catch(() => null);
    const prices = new Map(asArray(asRecord(live)?.prices).filter(isRecord)
      .filter(row => typeof row.tokenId === 'string' && tokens.includes(row.tokenId))
      .map(row => [row.tokenId, toNumber(row.price)]));
    for (const row of rows.values()) {
      const yes = prices.get(row.yesToken);
      const no = prices.get(row.noToken);
      if (yes && yes > 0 && yes < 1 && no && no > 0 && no < 1) {
        row.yes = yes;
        row.no = no;
      }
    }
  }

  const markets = [...rows.values()].filter(row => row.end > Date.now()).sort(byInterest);
  const error = !markets.length ? 'Polymarket questions unavailable'
    : results.some(result => result.status === 'rejected') ? 'Some questions unavailable' : undefined;
  return { markets, error };
}
