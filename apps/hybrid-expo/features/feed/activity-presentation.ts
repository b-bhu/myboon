import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { validMint } from '../token-detail/state';
import type { Liquidity } from './activity-data';

const epoch = (e: ActivityEvent) => Date.parse(e.observedAt);
export const fact = (e: ActivityEvent, label: string) => e.facts.find(f => f.label === label)?.value;
export const clean = (s: string) => s.replaceAll(' · ', ' / ');
export const venue = (e: ActivityEvent) => e.subject.split(' · ')[0];
export const poolName = (e: ActivityEvent) =>
  e.headline.split(' ').find(word => word.includes('/')) ?? e.symbol ?? clean(e.subject);

// Use the observation's own local offset, including on daylight-saving boundaries.
export function activityZone(iso: string) {
  const offset = -new Date(iso).getTimezoneOffset();
  if (!offset) return 'UTC';
  return 'UTC' + (offset > 0 ? '+' : '−') + Math.floor(Math.abs(offset) / 60) +
    (offset % 60 ? ':' + String(Math.abs(offset) % 60).padStart(2, '0') : '');
}

export function activityTime(iso: string, seconds = false) {
  const d = new Date(iso);
  return [d.getHours(), d.getMinutes(), ...(seconds ? [d.getSeconds()] : [])]
    .map(t => String(t).padStart(2, '0')).join(':');
}

export const activityDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const activityStamp = (iso: string) => activityDay(iso) + ' at ' + activityTime(iso) + ' ' + activityZone(iso);

export function parseTurnover(value?: string) {
  const match = value?.trim().match(/^\$(\d+(?:,\d{3})*(?:\.\d+)?)([KMBT]?)$/);
  if (!match) return undefined;
  const amount = Number(match[1].replaceAll(',', '')) * 1000 ** ['', 'K', 'M', 'B', 'T'].indexOf(match[2]);
  return Number.isFinite(amount) ? amount : undefined;
}

export function compactAmount(value: number) {
  const order = Math.min(4, Math.floor(Math.log10(Math.max(1, value)) / 3));
  return '$' + (value / 1000 ** order).toLocaleString('en-US', { maximumFractionDigits: value < 1 ? 6 : 2 }) + ['', 'K', 'M', 'B', 'T'][order];
}

function reading(e: ActivityEvent) {
  if (e.kind === 'sectors' && e.sectors?.length && e.metric.unit === 'usd' && e.window && /turnover/i.test(e.metric.label)) {
    return { amount: compactAmount(e.metric.value), label: e.window + ' turnover' };
  }
  if (e.kind !== 'discovery') return;
  const label = '24h turnover on ' + venue(e);
  const amount = fact(e, 'Turnover · 24h');
  if (e.metric.unit === 'rank' && amount && parseTurnover(amount) !== undefined) return { amount, label };
  if (e.metric.unit === 'usd' && e.window === '24h' && /turnover/i.test(e.metric.label) && /^#\d+$/.test(fact(e, 'Trending rank') ?? '')) {
    return { amount: compactAmount(e.metric.value), label };
  }
}

export function feedCopy(e: ActivityEvent) {
  const rank = fact(e, 'Trending rank');
  const opening = openedPool(e);
  const value = reading(e);
  const title = e.kind === 'discovery' && e.metric.unit === 'usd' && rank && value
    ? poolName(e) + ' trends ' + rank + ' on Solana'
    : opening ? poolName(e) + ' opens on ' + venue(e) : clean(e.headline);
  const context = value ? value.amount + ' in ' + value.label
    : opening ? opening.turnover + ' traded since opening' : clean(e.summary);
  return { title, context, ...value };
}

// Only compare the same observation definition. Never key by symbol or by headline alone.
function comparisonKey(e: ActivityEvent) {
  if (!reading(e) || !e.window.trim()) return;
  const sector = e.sectors?.find(row => row.volumeUsd === e.metric.value)?.categoryId;
  if (e.kind === 'sectors' && !sector) return;
  if (e.kind === 'discovery' && (!validMint(e.pool) || !validMint(e.mint) ||
    !validMint(e.quoteMint) || e.mint === e.quoteMint || !e.dex?.trim())) return;
  const rank = e.metric.unit === 'rank' ? e.metric.value : fact(e, 'Trending rank');
  return JSON.stringify([new Date(e.observedAt).toDateString(), e.kind, e.signal, e.subject, e.pool, e.mint, e.quoteMint,
    e.dex, e.headline, e.window, e.metric.label, e.metric.unit, e.metric.signed, e.attribution, rank, sector]);
}

export function groupedEvents(items: readonly ActivityEvent[]) {
  const unique = new Map(items.map(item => [item.id, item]));
  const groups = new Map<string, ActivityEvent[]>();
  for (const e of [...unique.values()].sort((a, b) => epoch(b) - epoch(a))) {
    const key = comparisonKey(e) ?? e.id;
    const rows = groups.get(key);
    if (rows) rows.push(e);
    else groups.set(key, [e]);
  }
  return [...groups.values()].map(group => group.reverse());
}

export function sectorComparison(items: readonly ActivityEvent[], selected?: ActivityEvent) {
  const sectors = items.filter(e => e.kind === 'sectors' && e.sectors?.length && e.metric.unit === 'usd')
    .sort((a, b) => epoch(b) - epoch(a));
  const focus = selected ?? sectors[0];
  if (!focus?.sectors?.length || focus.kind !== 'sectors') return;
  const matches = sectors.filter(e => e.id !== focus.id && e.window === focus.window && !!focus.window &&
    e.attribution === focus.attribution && e.sectors?.some(row => row.categoryId &&
      focus.sectors!.some(other => other.categoryId === row.categoryId)));
  const earlier = matches.find(e => epoch(e) < epoch(focus));
  const newer = !earlier && matches.reverse().find(e => epoch(e) > epoch(focus));
  const latest = newer || focus;
  const prior = newer ? focus : earlier;
  let change: {name: string; before: number; after: number; pct: number} | undefined;
  for (const row of latest.sectors!) {
    if (!row.categoryId) continue;
    const before = prior?.sectors?.find(other => other.categoryId === row.categoryId)?.volumeUsd;
    if (!before || before <= 0) continue;
    const pct = (row.volumeUsd / before - 1) * 100;
    if (Number.isFinite(pct) && pct !== 0 && (!change || Math.abs(pct) > Math.abs(change.pct))) {
      change = { name: row.name, before, after: row.volumeUsd, pct };
    }
  }
  return { latest, prior, change };
}

export function openedPool(e: ActivityEvent) {
  if (e.kind !== 'discovery') return;
  const opened = Date.parse(fact(e, 'Pool opened') ?? '');
  const snapshot = Date.parse(fact(e, 'Snapshot') ?? '');
  const turnover = fact(e, 'Turnover since open');
  if (!turnover || parseTurnover(turnover) === undefined || !Number.isFinite(snapshot - opened) || snapshot < opened) return;
  return { snapshot, turnover, seconds: Math.round((snapshot - opened) / 1000) };
}

export function laterRemoval(e: ActivityEvent, sample?: Liquidity) {
  const open = openedPool(e);
  if (!open || !sample?.asOf || sample.coverage === 'unsupported') return;
  const end = Date.parse(sample.asOf);
  return sample.items.filter(m => m.kind === 'remove' && m.volumeUsd != null && m.volumeUsd > 0 &&
    Date.parse(m.observedAt) > open.snapshot && Date.parse(m.observedAt) <= end)
    .sort((a, b) => b.volumeUsd! - a.volumeUsd!)[0];
}

export function eventLiquidityPath(event: ActivityEvent) {
  if ((event.kind !== 'discovery' && event.kind !== 'liquidity') || !validMint(event.pool) ||
    !validMint(event.quoteMint) || !event.dex ||
    !['pumpswap', 'meteora-damm-v2', 'meteora-dynamic-amm-v2'].includes(event.dex)) return;
  return '/market/discovery/solana/' + event.pool + '/liquidity?eventId=' + encodeURIComponent(event.id);
}

export function sameMovementSample(featured: ActivityEvent, event: ActivityEvent) {
  const path = eventLiquidityPath(featured);
  return !!path && path === eventLiquidityPath(event) && featured.mint === event.mint &&
    featured.quoteMint === event.quoteMint && featured.dex === event.dex;
}
