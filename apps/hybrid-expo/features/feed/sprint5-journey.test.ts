import assert from 'node:assert/strict';
import test from 'node:test';
import { SOL_MINT, coinIdentity, type TimelineAsset, type TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory } from '@myboon/shared/market-data';
import type { Holding, WalletEvent } from '@myboon/shared/wallet-summary';
import { fetchCalendarHistory } from './calendar.api';
import { comparable, playback, validIntent, validateHistory } from './inline-replay';
import { fetchMarkers, fetchStoriesPage } from './stories.api';
import { clusterMarkers } from './story-markers';
import { resolveActions } from './takeAction.routes';
import { postAssets, readPosition, timeline } from './timeline';
import { alertRoute } from './alerts';
import { publicUpdates, tokenRoute } from '../token-detail/state';
import { executeSwap } from '../swap/swap.api';
import { shouldRetrySwapBlock } from '../swap/swap.slippage';
import { settledSwapBalancesFromTransaction } from '../swap/swap-settle-balances';
import { holdingHref, selectHolding } from '../wallet/app-view/holding-detail';
import { mergeHistory } from '../wallet/wallet-history';
import { mergeUpdates, publicReferences, updatePath } from '../wallet/holding-updates';

const id = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
const stamp = (hour: number) => new Date(Date.UTC(2026, 10, 12, hour)).toISOString();
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
function attachment(assetKey: string): TimelineAsset {
  return { ...coinIdentity(assetKey)!, actions: ['swap', 'spot'], chart: { from: stamp(0), to: stamp(3), currency: 'USD', interval: '1h' } };
}
const primary = attachment('solana');
const post: TimelineUpdate = {
  id, entityName: 'Solana', entitySlug: 'solana', entityType: 'asset', body: 'Public body', headline: 'Public update',
  publishedAt: stamp(4), asset: null, chart: null, imageUrl: null, actions: [], assets: [primary, attachment('bitcoin')],
};
function series(asset: TimelineAsset): MarketHistory {
  return {
    instrument: asset.instrumentId!, ...asset.chart!, coverage: 'complete', asOf: stamp(4),
    opening: { time: stamp(0), close: 10 },
    attribution: 'Data by Coingecko API', points: [1, 2, 3].map(i => ({ time: stamp(i), close: 10 + i, volume: null })),
  };
}

test('offline Latest → Compare → Story → Swap → confirmed holding → paused Latest selection', async () => {
  const original = globalThis.fetch;
  const controller = new AbortController();
  let visible = true, submissions = 0, offline = true;
  const development = { kind: 'development', id: 'development:d', developmentId: 'd', occurredAt: stamp(2), text: 'Public development' };
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case '/latest-updates/timeline':
        if (offline) throw new Error('offline');
        return Response.json({ updates: visible ? [post] : [], nextCursor: null });
      case '/stories/solana/markers':
        assert.equal(url.searchParams.get('instrumentId'), 'coin:solana');
        return Response.json({ items: visible ? [development, { ...development, id: 'update:' + id, updateId: id, kind: 'update' }] : [], nextCursor: null });
      case '/swap/execute':
        submissions++;
        throw new DOMException('timeout', 'AbortError');
      default: throw new Error('Unexpected route ' + url.pathname);
    }
  };
  try {
    await assert.rejects(timeline(controller.signal));
    offline = false;
    const page = await timeline(controller.signal);
    const row = publicUpdates(page, SOL_MINT)[0]!;
    assert.equal(row.id, post.id);
    const lines = postAssets(row).map(asset => ({ asset,
      history: validateHistory(asset, row.publishedAt, 'at', series(asset), Date.parse(stamp(4)))! }));
    // A global SOL chart has no pool addresses. The mint remains available for Swap.
    assert.equal(lines[0]!.history.instrument, 'coin:solana');
    assert.equal(lines[0]!.asset.mint, SOL_MINT);
    assert.deepEqual(lines[0]!.history.points.map(p => p.close), [10, 11, 12, 13]);
    assert.equal(validateHistory(primary, row.publishedAt, 'at',
      { ...series(primary), baseAddress: SOL_MINT, quoteAddress: usdc }, Date.parse(stamp(4))), null);
    assert.equal(comparable(lines).length, 2);
    const markers = () => fetchMarkers(row.entitySlug, lines[0]!.history.instrument, stamp(0), stamp(3), controller.signal);
    const linked = await markers();
    assert.deepEqual(linked.map(item => item.updateId), [row.id]);
    const candles = [0, 1, 2].map(i => ({ timeMs: Date.parse(stamp(i)), open: 1, close: 1, high: 1, low: 1, volume: null }));
    assert.equal(clusterMarkers(linked, candles.slice(0, 2), 3600000, 320).length, 0);
    assert.equal(clusterMarkers(linked, candles, 3600000, 320)[0]?.at, 2);
    const last = lines[0]!.history.points.length - 1;
    const paused = playback({ index: last, playing: true }, 1, last);
    const anchor = readPosition(JSON.stringify({ anchor: { id: row.id, offset: 18 }, saved: [row.id] }));
    const [choice] = resolveActions(primary, [{ kind: 'swap', label: 'Swap', mint: SOL_MINT }]);
    if (!choice || choice.route.pathname !== '/swap') assert.fail('Expected exact Swap route');
    const mint = choice.route.params.token;
    assert.equal(mint, SOL_MINT);
    assert.equal(submissions, 0);
    await assert.rejects(executeSwap({ requestId: 'stub', signedTransaction: 'offline-placeholder' }),
      cause => !shouldRetrySwapBlock(cause, false));
    assert.equal(submissions, 1);
    const account = 'account-A';
    const transaction = {
      transaction: { message: { accountKeys: [account] } },
      meta: { preBalances: [0], postBalances: [1000000000],
        postTokenBalances: [{ owner: account, mint: usdc, uiTokenAmount: { amount: '0' } }] },
    };
    const settle = (walletAddress: string) => settledSwapBalancesFromTransaction(transaction, { walletAddress, inputMint: usdc, outputMint: mint });
    assert.equal(settle('account-B'), null);
    const balance = settle(account)!;
    const holding: Holding = { assetKey: 'native:solana', assetRef: primary.assetKey, mint, kind: 'native', quantityRaw: balance.balances[mint]!,
      decimals: 9, freshness: 'missing', move24hPct: null, quoteAt: null, valueUsd: null, priceUsd: null, source: 'chain', symbol: 'SOL' };
    const log: WalletEvent = { id: 'swap:tx-1', tx: 'tx-1', status: 'confirmed', kind: 'swap', at: stamp(5), sources: ['chain'],
      legs: [{ assetKey: holding.assetKey, deltaRaw: balance.receivedAtomic, decimals: holding.decimals }] };
    assert.deepEqual(mergeHistory([log], [log]), [log]);
    assert.equal(selectHolding([holding], mint)?.valueUsd, null);
    assert.equal(selectHolding([holding, { ...holding, kind: 'spl', assetKey: 'wrapped' }], mint), null);
    assert.deepEqual(holdingHref(mint), tokenRoute(mint));
    assert.equal(updatePath(publicReferences([holding])), '/latest-updates/by-assets?asset=solana');
    assert.equal(mergeUpdates([row], page.updates).length, 1);
    assert.equal(playback(paused, 'tick', last).index, 1);
    assert.deepEqual(anchor.anchor, { id, offset: 18 });
    visible = false;
    assert.deepEqual(await markers(), []);
    assert.deepEqual((await timeline(controller.signal, null, anchor.saved)).updates, []);
  } finally { globalThis.fetch = original; }
});

test('unranked coin history stays address-free, mismatched markets and empty Story pages fail closed', async () => {
  const coin = attachment('long-tail-coin');
  assert.equal(validIntent(coin, stamp(4)), true);
  assert.equal(validIntent({ ...coin, mint: SOL_MINT }, stamp(4)), false);
  assert.equal(validateHistory(coin, stamp(4), 'at', series(primary)), null);
  assert.deepEqual(resolveActions(coin, [{ kind: 'spot', label: 'Wrong venue', mint: SOL_MINT }]), []);
  assert.deepEqual(postAssets({ ...post, assets: [], entitySlug: 'federal-reserve' }), []);
  const original = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === '/stories') return Response.json({ stories: [], nextCursor: null });
    assert.equal(url.searchParams.get('seriesId'), 'earnings');
    assert.equal(url.searchParams.get('entity'), 'meta');
    return Response.json({ entity: { slug: 'meta' }, markets: [], releases: ['2026-11-12', '2026-08-12'].map(date =>
      ({ date, title: 'META earnings', startsAt: null, unit: null, actual: null, estimate: null, moves: [] })) });
  };
  try {
    assert.deepEqual(await fetchStoriesPage(), { stories: [], nextCursor: null });
    assert.deepEqual((await fetchCalendarHistory('meta', '2026-11-12', undefined, 'earnings')).releases.map(item => item.date), ['2026-08-12']);
    assert.equal(alertRoute({ kind: 'story', slug: 'https://outside.test' }), '/feed');
  } finally { globalThis.fetch = original; }
});
