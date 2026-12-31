import { decodeIndicator } from './indicator-data';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptTimeline, isActivityPage, visibleSample, type Liquidity } from './activity-data';
import { activityDay, activityZone, eventLiquidityPath, groupedEvents, laterRemoval, openedPool, sameMovementSample,
  sectorComparison } from './activity-presentation';
import type { ActivityEvent, ActivityPage } from '@myboon/shared/activity-engine';
import { isWalletActivityResult } from './wallet-activity.api';
import type { TokenHeatmapResult } from './token-heatmap.types';

const pool = '9RqDTfwCx2SgxsvKpspQHc38HUo3B6hRd3oR9JR966Ps';
const base = 'So11111111111111111111111111111111111111112';
const quote = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

const check = (id: string, hour: number, patch: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id, signal: 'search_' + pool, kind: 'discovery', observedAt: new Date(2026, 11, 12, hour).toISOString(),
  attribution: 'Provider', subject: 'PumpSwap · SOL/USDC', headline: 'SOL/USDC ranks #5', window: 'Search snapshot',
  mint: base, quoteMint: quote, dex: 'pumpswap', pool, coverage: 'Sample', summary: 'Turnover includes buys and sells.',
  metric: { label: 'Search rank', value: 5, unit: 'rank' }, facts: [{label:'Turnover · 24h', value:'$6.43K'}], ...patch,
});

test('only comparable checks share a headline and each ID remains selectable in local-day order', () => {
  const first = check('first', 10);
  const last = check('last', 23);
  const next = check('tomorrow', 24);
  const groups = groupedEvents([last, next, first, check('middle', 13), first]);
  assert.deepEqual(groups.map(rows => rows.map(e => e.id)), [['tomorrow'], ['first','middle','last']]);
  assert.notEqual(activityDay(last.observedAt), activityDay(next.observedAt));
  assert.match(activityZone(last.observedAt), /^UTC/);
  for (const patch of [
    { pool: quote }, { quoteMint: pool }, { mint: undefined }, { dex: 'other' }, { window: '1h' },
    { metric: {...first.metric, value: 4} }, { headline: 'Different' }, { attribution: 'Other' },
    { facts: [] }, { facts: [{label:'Turnover · 24h', value:'Unavailable'}] },
  ]) assert.equal(groupedEvents([first, {...last, ...patch}]).length, 2);
});

test('sector change matches IDs, skips zero and absent baselines and keeps the selected observation', () => {
  const row = (name: string, volumeUsd: number) => ({categoryId: name, name, volumeUsd});
  const a = check('a', 8, { kind:'sectors', window:'24h', metric:{unit:'usd', label:'DeFi turnover', value:100},
    sectors:[row('DeFi', 100), row('AI',20), row('Memes',0)] });
  const b = {...a, id:'b', observedAt:check('b', 14).observedAt,
    sectors:[row('Memes',1000), row('Gaming',1500), row('AI', 2), row('DeFi', 110)]};
  const comparison = sectorComparison([a, b, {...b, id:'hour', window:'1h'}], a);
  assert.equal(comparison?.prior?.id, 'a');
  assert.equal(comparison?.latest.id, 'b');
  assert.deepEqual(comparison?.change, {name:'AI', before:20, after:2, pct:-90});
  assert.equal(sectorComparison([a])?.change, undefined);
  assert.equal(sectorComparison([a, {...b, attribution:'Different'}])?.prior, undefined);
});

test('featured liquidity is bound to the exact event and only reports a later removal from the loaded sample', () => {
  const opening = check('opening', 10, {facts:[
    {label:'Pool opened',value:'2026-12-11T08:00:00Z'}, {label:'Snapshot',value:'2026-12-11T08:00:18Z'},
    {label:'Turnover since open',value:'$25.31K'},
  ]});
  assert.equal(openedPool(opening)?.seconds,18);
  assert.equal(openedPool({...opening, facts: opening.facts.slice(1)}), undefined);
  assert.match(eventLiquidityPath(opening)!, /liquidity\?eventId=opening$/);
  assert.equal(sameMovementSample(opening, {...opening, mint:quote}), false);
  assert.equal(sameMovementSample(opening, {...opening, id:'other'}), false);
  const movement: Liquidity = {coverage:'partial', attribution:'CG', nextCursor:'page', asOf:'2026-12-11T08:01:00Z',
    items:[19, 17, 26, 32, 40].map((second,i) => ({id:String(i), observedAt:'2026-12-11T08:00:' + second + 'Z',
      kind:i === 4 ? 'add' : 'remove', volumeUsd:[10, 500, 300, 100, 800][i]}))};
  assert.equal(laterRemoval(opening, movement)?.volumeUsd, 300);
  assert.equal(laterRemoval(opening, {...movement,items:[]}), undefined);
});

test('refresh compares against the first page, retains pending across pagination and rejects older snapshots', () => {
  const initial: ActivityPage = {asOf:'2026-12-11T08:00:00Z', partial:false, nextCursor:'a', items:[check('recent', 8)]};
  const start = acceptTimeline({}, initial, true, false);
  const prior = acceptTimeline(start, {...initial,items:[...initial.items,check('earlier',7)],nextCursor:'b'},true,false,'a');
  const same = acceptTimeline(prior, {...initial,nextCursor:'new-cursor'}, true,true);
  assert.equal(same.pending, undefined);
  assert.deepEqual(same.page?.items.map(e => e.id), ['recent','earlier']);
  const incoming = {...initial,asOf:'2026-12-11T08:02:00Z',items:[check('fresh',9)]};
  const held = acceptTimeline(same, incoming, true, true);
  const stale = acceptTimeline(held,initial,true,true);
  assert.equal(stale.error,'retry');
  assert.equal(stale.pending?.items[0].id,'fresh');
  const older = acceptTimeline(stale, {...initial,nextCursor:null,items:[check('last',6)]}, true,false,'b');
  assert.deepEqual(older.page?.items.map(e => e.id), ['recent','earlier','last']);
  assert.equal(older.pending?.items[0].id,'fresh');
  const filtered = acceptTimeline({overview:start.overview},incoming,false,false);
  assert.equal(filtered.overview,start.overview);
  assert.equal(filtered.page?.items[0].id,'fresh');
});
const asOf = '2026-12-13T00:00:00Z';
const common = { scope: 'solana', coverage: 'sample', asOf, attribution: 'CG', nextCursor: null };
const item = { poolId: 'solana:' + pool, pool, network: 'solana', name: 'SOL / USDC', base, quote,
  volumeUsd: 33, liquidityUsd: null };

test('attention and search accept ten one-based ranks and reject a zero-ranked first pool', () => {
  const items = Array.from({ length: 10 }, (_, i) => {
    const address = '0x' + (i + 1).toString(16).padStart(40, '0');
    return { poolId: 'eth:' + address, pool: address, network: 'eth', name: 'WETH / USDC',
      base: '0x' + 'a'.repeat(40), quote: '0x' + 'b'.repeat(40), venue: 'uniswap_v3',
      rank: i + 1, rankAt: asOf, volumeUsd: 125.5, liquidityUsd: 25000, period: '24h' };
  });
  const page = { ...common, scope: 'cross-network', items };
  for (const path of ['/market/activity/attention', '/market/discovery?kind=search']) {
    assert.equal(isActivityPage(page, path), true);
    for (const rank of [0, -1, 1.5, '1']) {
      assert.equal(isActivityPage({ ...page, items: [{ ...items[0], rank }, ...items.slice(1)] }, path), false);
    }
    assert.equal(isActivityPage({ ...page, items: [item, items[9]] }, path), true);
  }
});

test('pool and liquidity pages reject wrong networks, duplicates and unknown coverage', () => {
  const path = '/market/discovery?kind=trending';
  assert.equal(isActivityPage({ ...common, items: [item] }, path), true);
  assert.equal(isActivityPage({ ...common, items: [item, item] }, path), false);
  assert.equal(isActivityPage({ ...common, items: [{ ...item, network: 'eth' }] }, path), false);
  assert.equal(isActivityPage({ ...common, items: [item] }, '/market/activity/sectors'), false);
  const events = '/market/discovery/solana/' + pool + '/liquidity';
  assert.equal(isActivityPage({ ...common, coverage: 'unsupported', items: [] }, events), true);
  assert.equal(isActivityPage({ ...common, coverage: 'page', items: [{ id: '1', kind: 'add', volumeUsd: null, observedAt: asOf }] }, events), true);
  assert.equal(isActivityPage({ ...common, items: [] }, events), false);
});

test('stale or failed heatmap reads hide prices without mutating the accepted sample', () => {
  const sample = { interval: '1h', status: 'ready', fetchedAt: asOf, tokens: [{ priceUsd: 1, priceChangePct: 2 }] } as TokenHeatmapResult;
  assert.equal(visibleSample(sample, '1h', 'offline', Date.parse(asOf))?.tokens[0].priceChangePct, null);
  assert.equal(visibleSample(sample, '1h', null, Date.parse(asOf))?.tokens[0].priceUsd, 1);
  assert.equal(visibleSample(sample, '6h', null, Date.parse(asOf)), null);
  assert.equal(visibleSample(sample, '1h', null, Date.parse(asOf) + 1_800_000), null);
});

test('public wallet transfers require provenance and a verified direction without KOL labels', () => {
  const transfer = { id: 't', wallet: pool, signature: '5'.repeat(88), mint: quote, direction: 'in', amount: null, observedAt: asOf };
  const result = { chain: 'solana', source: 'coingecko', status: 'partial', partial: true, stale: false, fetchedAt: asOf,
    nextRefreshAt: null, attribution: 'CG', coverage: { tokens: [{ address: base, symbol: 'SOL', name: 'Solana' }],
      walletCount: 1, limited: true, lookbackDays: 30 }, provenance: [{ wallet: pool, role: 'holder', seed: base }],
    streams: { trades: 'unavailable', transfers: 'ready' }, activities: [], transfers: [transfer] };
  assert.equal(isWalletActivityResult(result), true);
  for (const patch of [{ direction: 'sell' }, { wallet: quote }, { mint: null }, { amount: -1 }])
    assert.equal(isWalletActivityResult({ ...result, transfers: [{ ...transfer, ...patch }] }), false);
  assert.equal(isWalletActivityResult({ ...result, provenance: [] }), false);
});

test('sentiment may omit prior change, flows replace revisions and distinguish missing from zero', () => {
  const envelope = { ...common, provider: 'test', updatedAt: asOf, stale: false };
  const sentiment = { observedAt: asOf, value: 52, scale: '0–100' };
  assert.deepEqual(decodeIndicator('sentiment', { ...envelope, items: [sentiment] })?.items, [sentiment]);
  const first = { assetId: 'btc', tradingDate: '2026-12-11', netFlow: 0, revision: 1, currency: 'USD', status: 'preliminary' };
  const correction = { ...first, revision: 2, netFlow: -12, status: 'final' };
  const closed = { ...first, tradingDate: '2026-12-12', netFlow: null, status: 'closed' };
  assert.deepEqual(decodeIndicator('us-etf-flows', { ...envelope, items: [correction, first, closed] })?.items, [closed, correction]);
  assert.equal(decodeIndicator('us-etf-flows', { ...envelope, items: [{ ...first, status: 'missing' }] }), null);
});
