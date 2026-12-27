import { fetchWithTimeout } from '../../../lib/api';
import type { UpDownHistory, UpDownRound, UpDownRounds } from '../polymarket.api';
import { client } from './client';
import { cryptoSeries } from './config';
import { assetId, isCurrentRound, listCatalogEvents, open, type Match } from './catalog';

type Asset = UpDownRound['asset'];
type Duration = UpDownRound['duration'];

const series = (Object.keys(cryptoSeries) as Asset[]).flatMap(asset =>
  (Object.keys(cryptoSeries[asset]) as Duration[]).map(duration => ({
    asset, duration, id: cryptoSeries[asset][duration],
  })),
);

function numeric(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

type Contract = NonNullable<ReturnType<typeof assetId>>;
type ActiveRound = UpDownRound & { clobTokenIds: [Contract, Contract]; endDate: string };

function mapRound(event: Match, asset: Asset, duration: Duration): ActiveRound | null {
  const market = event.markets[0];
  const { startTime, endDate } = event.schedule;
  if (!event.slug || !startTime || !endDate || event.markets.length !== 1 || !market.conditionId || !open(market)) return null;
  const sides = ['yes', 'no'] as const;
  const up = sides.find(side => /^(up|higher)$/i.test(market.outcomes[side].label));
  const down = sides.find(side => /^(down|lower)$/i.test(market.outcomes[side].label));
  if (!up || !down) return null;
  const higher = assetId(market, up);
  const lower = assetId(market, down);
  if (!higher || !lower || higher === lower) return null;

  // Polymarket may publish the target after the window opens. Never substitute a
  // candle or spot price for the market's official reference.
  const target = numeric(event.metadata?.priceToBeat);
  const priceToBeat = target && target > 0 ? target : null;
  return {
    slug: event.slug, asset, duration, startDate: startTime, endDate,
    question: event.title ?? market.question ?? event.slug,
    active: true, closed: false, conditionId: market.conditionId,
    volume24h: numeric(event.metrics.volume24hr ?? market.metrics.volume24hr),
    clobTokenIds: [higher, lower],
    upPrice: numeric(market.outcomes[up].price), downPrice: numeric(market.outcomes[down].price),
    resolutionSource: market.resolution.source ?? event.resolution.source ?? null,
    rules: market.description ?? null,
    priceToBeat,
    priceToBeatSource: priceToBeat === null ? null : {
      value: priceToBeat, source: 'polymarket', symbol: asset.toUpperCase() + 'USD',
      interval: duration, valueType: 'priceToBeat', boundaryTime: startTime, observedAt: new Date().toISOString(),
    },
    currentPrice: null, currentPriceSource: null,
  };
}

// The SDK's asset price history is for prediction shares. Keep the existing
// indicative Binance spot chart separate from Polymarket's resolution data.
async function binance(path: string, params: Record<string, string>) {
  const response = await fetchWithTimeout('https://api.binance.com/api/v3/' + path + '?' + new URLSearchParams(params),
    { timeoutMs: 5000 });
  if (!response.ok) throw new Error('Spot price unavailable');
  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error('Invalid spot price response');
  return data;
}

const symbol = (asset: Asset) => asset.toUpperCase() + 'USDT';

async function loadSnapshot(): Promise<UpDownRounds> {
  const now = new Date();
  const { items } = await listCatalogEvents({
    seriesIds: series.map(s => s.id), closed: false, startTimeMax: now, endDateMin: now,
    order: 'endDate', ascending: true, pageSize: series.length * 2,
  }).firstPage();
  const result: UpDownRounds = { btc: { hourly: null, daily: null }, eth: { hourly: null, daily: null } };
  const rounds = series.flatMap(({ asset, duration, id }) => {
    const event = items.find(e => e.series.some(s => Number(s.id) === id) && isCurrentRound(e, now));
    const round = event && mapRound(event, asset, duration);
    return round ? [round] : [];
  });
  if (!rounds.length) return result;
  const assets = [...new Set(rounds.map(r => symbol(r.asset)))];
  const [quotes, spots] = await Promise.all([
    client.fetchMidpoints(rounds.flatMap(r => r.clobTokenIds.map(assetId => ({ assetId })))).catch(() => null),
    binance('ticker/price', { symbols: JSON.stringify(assets) }).catch(() => []),
  ]);
  const observedAt = new Date();
  for (const round of rounds) {
    if (Date.parse(round.endDate) <= observedAt.getTime()) continue;
    const [up, down] = round.clobTokenIds;
    round.upPrice = numeric(quotes?.[up]) ?? round.upPrice;
    round.downPrice = numeric(quotes?.[down]) ?? round.downPrice;
    const ticker = symbol(round.asset);
    const value = numeric(spots.find(row => row?.symbol === ticker)?.price);
    if (value && value > 0) {
      round.currentPrice = value;
      round.currentPriceSource = { value, source: 'binance_rest', symbol: ticker, observedAt: observedAt.toISOString() };
    }
    result[round.asset][round.duration] = round;
  }
  return result;
}

// Discover requests the round and chart together. Share just the active request.
let inFlight: Promise<UpDownRounds> | undefined;
export function fetchUpDownRounds(): Promise<UpDownRounds> {
  return inFlight ??= loadSnapshot().finally(() => { inFlight = undefined; });
}

export async function fetchUpDownHistory(asset: Asset, duration: Duration): Promise<UpDownHistory> {
  const round = (await fetchUpDownRounds())[asset][duration];
  if (!round?.startDate || !round.endDate) throw new Error('Round unavailable');
  const { slug, startDate, endDate, priceToBeat, currentPrice } = round;
  const interval = duration === 'hourly' ? '1m' : '5m';
  const tailMinutes = duration === 'hourly' ? 15 : 240;
  const now = Date.now();
  const rows = await binance('klines', {
    symbol: symbol(asset), interval, startTime: String(Date.parse(startDate) - tailMinutes * 60_000),
    endTime: String(now), limit: '1000',
  });
  if (Date.now() >= Date.parse(endDate)) throw new Error('Round ended');
  const points = rows.flatMap(row => {
    if (!Array.isArray(row)) return [];
    const t = numeric(row[6]);
    const p = numeric(row[4]);
    return t && t <= now && p && p > 0 ? [{ t, p }] : [];
  });
  const source = round.currentPriceSource;
  if (source && Date.parse(source.observedAt) > (points.at(-1)?.t ?? 0)) {
    points.push({ t: Date.parse(source.observedAt), p: source.value });
  }
  return { asset, duration, slug, startDate, endDate, priceToBeat, currentPrice,
    source: 'binance', symbol: symbol(asset), interval, points };
}
