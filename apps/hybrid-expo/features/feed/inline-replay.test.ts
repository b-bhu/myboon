import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineAsset, TimelinePage, TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory } from '@myboon/shared/market-data';
import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates';
import { playback, validateHistory, activityThrough, comparable } from './inline-replay';
import { parseTimeline, readPosition, refreshTimeline, timeline } from './timeline';
import { resolveActions } from './takeAction.routes';
import { subscribeHistory } from './use-replay';

const h = 3600000;
test('older APIs still provide readable updates, without assuming market intent or masking an outage', async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  try {
    globalThis.fetch = async url => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      if (path.endsWith('/timeline')) return new Response(null, { status: 404 });
      return Response.json({ updates: [{ id: 'old', entitySlug: 'solana', entityName: 'Solana', entityType: 'asset',
        headline: 'Legacy post', whatHappened: 'One', howWeGotHere: 'Two', whatToWatch: 'Three', sources: [],
        publishedAt: new Date(0).toISOString() }] });
    };
    const signal = new AbortController().signal;
    const page = await timeline(signal);
    assert.deepEqual(calls, ['/latest-updates/timeline','/latest-updates']);
    assert.equal(page.nextCursor, null);
    assert.equal(page.updates[0].body, 'One\n\nTwo\n\nThree');
    assert.equal(page.updates[0].chart, null);
    assert.deepEqual(page.updates[0].assets, []);
    assert.deepEqual((await timeline(signal, null, ['other'])).updates, []);
    await assert.rejects(timeline(signal, 'next'));
    globalThis.fetch = async () => new Response(null, { status: 503 });
    await assert.rejects(timeline(signal));
  } finally { globalThis.fetch = original; }
});
const when = (n: number) => new Date(Date.UTC(2026, 9, 1) + h * n).toISOString();
const asset: TimelineAsset = {
  assetKey: 'solana', instrumentId: 'solana:pool:' + SOL_POOL, name: 'Solana', symbol: 'SOL',
  mint: SOL_MINT, actions: ['swap', 'spot', 'perps'], chart: { from: when(0), to: when(3), interval: '1h', currency: 'USD' },
};
const history: MarketHistory = {
  ...asset.chart!, baseAddress: SOL_MINT, quoteAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  instrument: asset.instrumentId!, attribution: 'Data by Coingecko API', asOf: when(4), coverage: 'complete',
  points: [1, 2, 3].map(i => ({ time: when(i), close: 60 - i, volume: null })),
};
const post = (id: string): TimelineUpdate => ({
  id, body: 'Text', entityName: 'Solana', entityType: 'asset', entitySlug: 'solana', headline: id,
  publishedAt: when(3), asset: null, chart: null, actions: [], imageUrl: null, assets: [asset],
});

test('complete history validates exact asset, orientation, UTC grid and publication cutoff', () => {
  const check = (changes: Partial<MarketHistory>) => validateHistory(asset, when(3), 'at', { ...history, ...changes }, Date.parse(when(4)));
  assert.deepEqual(check({}), history);
  for (const change of [{ baseAddress: 'wrong' }, { quoteAddress: SOL_MINT }, { instrument: 'coin:solana' },
    { asOf: when(5) }, { to: when(4) }, { points: history.points.slice(1) }, { attribution: '' },
    { points: history.points.map(point => ({ ...point, close: 0 })) }, { points: history.points.map(point => ({ ...point, time: when(1) })) }])
    assert.equal(check(change), null);
  assert.equal(validateHistory(asset, when(2), 'at', history), null);
  const since = { ...history, from: when(3), to: when(4), points: [{ time: when(4), close: 54, volume: null }] };
  assert.equal(validateHistory(asset, when(3.5), 'since', since), null);
  const valid = { ...since, baseline: { time: when(3), close: 55 } };
  assert.equal(validateHistory(asset, when(3.5), 'since', valid, Date.parse(when(4)))?.points[0]?.close, 55);
  assert.equal(validateHistory(asset, when(3.5), 'since', valid, Date.parse(when(6))), null);
});

test('replay starts deliberately, pauses on inspection, ends and respects reduced motion', () => {
  const end = { index: 2, playing: false };
  const start = playback(end, 'toggle', 2);
  assert.deepEqual(start, { index: 0, playing: true });
  assert.deepEqual(playback(end, 'toggle', 2, true), { index: 0, playing: false });
  const freeze = playback(start, 1, 2);
  assert.deepEqual(playback(freeze, 'tick', 2), freeze);
  assert.deepEqual(playback(playback(freeze, 'toggle', 2), 'tick', 2), end);
  assert.equal(playback(start, 'pause', 2).playing, false);
  assert.equal(playback(start, -3, 2).index, 0);
});

test('one cursor gates all classified shares and unknown trades independently', () => {
  const activity = { ...history, buckets: history.points.map((point, i) => ({
    time: point.time, volumeUsd: i, tradeCount: i === 2 ? null : i, buyVolumeUsd: i, sellVolumeUsd: 0,
  })) };
  const line = { asset, history, activity };
  assert.deepEqual(activityThrough(line, 0), { volume: 0, trades: 0, buy: null, sell: null });
  assert.deepEqual(activityThrough(line, 2), { volume: 3, trades: null, buy: 100, sell: 0 });
  assert.equal(activityThrough(line, 1).trades, 1);
  assert.equal(comparable([line, { ...line, history: { ...history, from: when(1) } }]).length, 0);
  assert.equal(comparable([line, { ...line, asset: { ...asset, assetKey: 'bitcoin' } }]).length, 2);
});

test('refresh overlaps the cursor chain once, preserves equal timestamps and repeated entities', async () => {
  const previous = { updates: [post('b'), post('a')], nextCursor: 'tail' };
  const pages: TimelinePage[] = [{ updates: [post('e'), post('d')], nextCursor: 'head' }, { updates: [post('c'), post('b')], nextCursor: 'overlap' }];
  const result = await refreshTimeline(previous, new AbortController().signal, async () => pages.shift()!);
  assert.deepEqual(result.updates.map(item => item.id), ['e', 'd', 'c', 'b', 'a']);
  assert.equal(result.nextCursor, 'tail');
  const legacy = { ...post('a'), body: '', whatHappened: 'One', whatToWatch: 'Two' };
  const parsed = parseTimeline({ updates: [legacy, legacy], nextCursor: null });
  assert.deepEqual(parsed.updates.map(item => item.body), ['One\n\nTwo']);
  assert.equal(readPosition('bad').anchor, null);
  assert.deepEqual(readPosition('{"saved":["a"],"anchor":{"id":"a","offset":13,"price":72}}'), { saved: ['a'], anchor: { id: 'a', offset: 13 } });
});

test('exact approved routes fail closed on other mints and contracts', () => {
  assert.deepEqual(resolveActions(asset, [{ kind: 'swap', label: 'Swap', mint: 'wrong' }, { kind: 'perps', label: 'Trade', symbol: 'BTC-PERP' }]), []);
  const actions = resolveActions(asset, [{ kind: 'spot', label: 'Spot', mint: SOL_MINT }, { kind: 'perps', label: 'Trade', symbol: 'SOL-PERP' }]);
  assert.deepEqual(actions.map(action => action.route.params), [{ token: SOL_MINT }, { symbol: 'SOL-PERP' }]);
});

test('shared history readers retry a failed read and release outstanding requests', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => ++calls === 1 ? new Response(null, { status: 503 }) : Response.json(history);
    const first = subscribeHistory('/history', 'one'), other = subscribeHistory('/history', 'one');
    first.release();
    await assert.rejects(other.promise);
    other.release();
    const retry = subscribeHistory('/history', 'one');
    assert.deepEqual(await retry.promise, history);
    retry.release();
    assert.equal(calls, 2);
  } finally { globalThis.fetch = original; }
});
