import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Holding,
  WalletSummary,
  WalletMeteoraPosition,
  WalletPerpPositionDetail,
} from '@myboon/shared/wallet-summary';
import { assetOwnership, atomic, spotProjection, units } from './asset-ownership';
import { sourceGroups, walletActions } from './asset-sources';
import { resolveWalletTokenPrefill } from './move-prefill';
import { SOL_ADDRESS } from './token-history';
import { triggerBar, probability } from './app-view/holding-bars';

const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const skip = { status: 'not_connected', valueUsd: null, summary: null };
const summary = {
  apps: {
    spot: { status: 'ok', valueUsd: 125.28 },
    meteora: {
      status: 'ok',
      valueUsd: 140,
      summary: { totalPools: 1, pools: [{ poolAddress: 'pool', valueUsd: 140 }] },
    },
    polymarket: skip,
    pacifica: skip,
    phoenix: {
      status: 'ok',
      valueUsd: 180,
      summary: {
        collateralUsd: null, quoteCollateralUsdc: 180,
        unrealizedPnlUsd: 0,
        positionCount: 1,
        positions: [{ symbol: 'SOL', size: 1e9 }],
      },
    },
  },
} as unknown as WalletSummary;
const wallet = {
  assetKey: 'solana:spl:' + mint,
  kind: 'spl',
  mint,
  symbol: 'USDC',
  decimals: 6,
  valueUsd: '125.28',
  quantityRaw: '125280000',
} as Holding;
const holdings = { items: [wallet], partial: false, asOf: '', gaps: [] };
const positions = ['one', 'two'].map((address) => ({
  address,
  poolAddress: 'pool',
  balances: { x: { amount: '70', usd: 70 }, y: { amount: '0', usd: 0 } },
})) as WalletMeteoraPosition[];
const meta = new Map([
  [
    'pool',
    {
      base: mint,
      quote: 'other',
      baseDecimals: 6,
      quoteDecimals: 8,
      tokenXSymbol: 'USDC',
      tokenYSymbol: 'SOL',
      currentPrice: null,
      baseFeePct: null,
    },
  ],
]);
test('exact quantities and source limits, including two positions per pool and a perp', () => {
  const { assets, residuals } = assetOwnership(summary, holdings, positions, meta);
  assert.equal(assets.length, 1);
  assert.equal(assets[0].item.quantityRaw, '445280000');
  assert.equal(assets[0].item.valueUsd, '445.28');
  assert.equal(assets[0].wallet?.quantityRaw, '125280000');
  assert.deepEqual(
    assets[0].sources.map((s) => s.availableRaw),
    ['125280000', null, null, null],
  );
  assert.deepEqual(
    assets[0].sources.filter((s) => s.position).map((s) => s.position?.address),
    ['one', 'two'],
  );
  assert.equal(residuals[0].usd, 0);
  assert.equal(units(atomic('123456789101112131415.012300', 6)!, 6), '123456789101112131415.0123');
  assert.equal(atomic('0.0000011', 6), null);
});
test('signed account equity reconciles once, with owned quote distinct from the Move limit', () => {
  const snapshot = structuredClone(summary);
  const slot = snapshot.apps.phoenix;
  slot.valueUsd = 12;
  Object.assign(slot.summary!, { equityUsd: 12, quoteCollateralUsdc: 11, withdrawableUsdc: 2.5, unrealizedPnlUsd: 1 });
  const owned = () => assetOwnership(snapshot, null, [], new Map());
  const result = owned();
  assert.equal(result.assets.length, 1);
  assert.equal(result.assets[0].item.symbol, 'USDC');
  assert.equal(result.assets[0].item.quantityRaw, '11000000');
  assert.equal(result.assets[0].sources[0].availableRaw, '2500000');
  assert.equal(result.residuals.find((r) => r.id === 'phoenix')?.usd, 1);
  for (const quote of [null, -1, 12]) {
    slot.summary!.quoteCollateralUsdc = quote;
    const { assets, residuals } = owned();
    assert.equal(assets.length, 0);
    assert.equal(residuals.find((r) => r.id === 'phoenix')?.usd, 12);
  }
  slot.valueUsd = -4;
  Object.assign(slot.summary!, { quoteCollateralUsdc: 11, unrealizedPnlUsd: -15 });
  assert.equal(owned().residuals.find((r) => r.id === 'phoenix')?.usd, -4);
});

test('staleness applies only to the contributing venue, including cached ok summaries', () => {
  for (const id of ['spot', 'meteora', 'phoenix', 'polymarket'] as const) {
    const result = assetOwnership(summary, holdings, positions, meta, false, new Set([id]));
    const asset = result.assets[0];
    assert.equal(asset.sources[0].availableRaw, id === 'spot' ? null : '125280000');
    assert.equal(asset.sources.filter((s) => s.position).length, id === 'meteora' ? 0 : 2);
    assert.equal(asset.sources.some((s) => s.id === 'phoenix'), id !== 'phoenix');
    assert.equal(asset.partial, id === 'spot');
    assert.equal(result.meteoraOutOfSync, false);
    const residual = result.residuals.reduce((sum, r) => sum + (r.usd ?? 0), 0);
    assert.equal(Number(asset.item.valueUsd) + residual, 445.28);
  }
});

test('different LP marks request reconciliation without attributing unverified units', () => {
  const changed = structuredClone(positions);
  changed[0].balances!.x.usd = 70.0006;
  const mismatch = assetOwnership(summary, holdings, changed, meta);
  assert.equal(mismatch.meteoraOutOfSync, true);
  assert.equal(mismatch.assets[0].item.quantityRaw, '305280000');
  assert.equal(mismatch.residuals.find((r) => r.id === 'meteora')?.usd, 140);
  assert.equal(assetOwnership(summary, holdings, positions, new Map()).meteoraOutOfSync, false);
  assert.equal(assetOwnership(summary, holdings, positions, meta).meteoraOutOfSync, false);
});

test('incomplete, duplicate or unverified LP snapshots remain unsplit', () => {
  for (const result of [
    assetOwnership(summary, holdings, positions, new Map()),
    assetOwnership(summary, holdings, positions, meta, true),
    assetOwnership(summary, holdings, [positions[0], positions[0]], meta),
    assetOwnership(summary, holdings, [positions[0]], meta),
  ]) {
    assert.equal(result.assets[0].item.quantityRaw, '305280000');
    assert.equal(result.residuals.find((s) => s.id === 'meteora')?.usd, 140);
  }
  const stale = assetOwnership(summary, { ...holdings, partial: true }, positions, meta, false, new Set(['spot', 'meteora', 'phoenix', 'polymarket']));
  assert.equal(stale.assets[0].sources[0].availableRaw, null);
  assert.equal(stale.assets[0].partial, true);
});
test('same symbols, native and wrapped identities, and secondary quotes do not create value', () => {
  const unpriced = {
    ...wallet,
    symbol: 'SOL',
    mint: 'wrapped',
    assetKey: 'solana:spl:wrapped',
    valueUsd: null,
    priceUsd: '77',
  };
  const result = assetOwnership(
    summary,
    {
      ...holdings,
      items: [
        wallet,
        unpriced,
        { ...unpriced, kind: 'native', assetKey: 'solana:native:wrapped' },
        { ...unpriced, mint: 'other', assetKey: 'solana:spl:other' },
      ],
    },
    positions,
    meta,
  );
  assert.equal(result.assets.filter((r) => r.item.symbol === 'SOL' && r.item.valueUsd === null).length, 3);
});
test('pUSD is independent of USDC, prediction value stays separate', () => {
  const poly = {
    status: 'ok' as const,
    valueUsd: 32,
    summary: {
      cashUsd: 12,
      openPositionsValueUsd: 19,
      readyToCollectUsd: 1,
      totalPnlUsd: 0,
      openPositionCount: 1,
    },
  };
  const result = assetOwnership(
    { ...summary, apps: { ...summary.apps, polymarket: poly } },
    holdings,
    positions,
    meta,
  );
  assert.equal(result.assets[1].item.symbol, 'pUSD');
  assert.equal(result.assets[1].item.valueUsd, '12');
  assert.equal(result.residuals.find((s) => s.id === 'polymarket')?.usd, 20);
});
test('trigger labels follow price, missing/invalid evidence stays unknown, outcome price never inverted', () => {
  const bar = (tp: number | null, sl: number | null, mark: number | null, side = 'long') =>
    triggerBar({
      takeProfitPriceUsd: tp,
      stopLossPriceUsd: sl,
      markPriceUsd: mark,
      side,
    } as WalletPerpPositionDetail);
  assert.equal(bar(20, 10, 11).left.label, 'SL');
  assert.equal(bar(10, 20, 11, 'short').left.label, 'TP');
  assert.equal(bar(10, 20, 11).dot, 10);
  assert.equal(bar(10, 20, 50).dot, 100);
  assert.equal(bar(10, 10, 5).dot, 50);
  assert.equal(bar(10, null, 5).dot, 50);
  assert.equal(bar(10, null, NaN).dot, null);
  assert.equal(probability(0.76), 76);
  assert.equal(probability(0.68), 68);
  assert.equal(probability(null), null);
});
test('out of sync spot snapshots keep quantities and show the summary once', () => {
  const model = assetOwnership(
    summary,
    { ...holdings, items: [{ ...wallet, valueUsd: '123' }] },
    positions,
    meta,
  );
  assert.equal(model.residuals.find((r) => r.id === 'spot')?.usd, 125.28);
  assert.equal(model.assets[0].sources[0].availableRaw, null);
  assert.equal(model.assets[0].item.valueUsd, '320');
});

test('a loss stays in net equity and missing Spot does not contribute marked values', () => {
  const snapshot = structuredClone(summary);
  snapshot.apps.phoenix.valueUsd=80;
  Object.assign(snapshot.apps.phoenix.summary!, {quoteCollateralUsdc:100, unrealizedPnlUsd:-20});
  Object.assign(snapshot.apps.spot, {status:'unavailable', valueUsd:null, summary:null});
  const {assets,residuals}=assetOwnership(snapshot,holdings,positions,meta);
  assert.equal(assets[0].item.valueUsd,'140');
  assert.equal(assets[0].sources.find(s=>s.id==='spot')?.usd,null);
  assert.equal(residuals.find(r=>r.id==='phoenix')?.usd,80);
  assert.equal(assets.reduce((s,a)=>s+Number(a.item.valueUsd),0)+residuals.reduce((s,r)=>s+(r.usd??0),0),220);
});

test('different quote instants reconcile only when summary token identity and units match',()=>{
  const snapshot=structuredClone(summary);
  snapshot.apps.spot.summary={tokenCount:1,tokens:[{mint,symbol:'USDC',iconUrl:null,balance:125.28,priceUsd:1,valueUsd:125.28}]};
  const newer={...holdings,items:[{...wallet,valueUsd:'125.26'}]};
  const joined=assetOwnership(snapshot,newer,positions,meta);
  assert.equal(joined.assets[0].item.valueUsd,'445.28');
  assert.equal(joined.assets[0].wallet, newer.items[0]);
  assert.equal(joined.assets[0].wallet?.valueUsd, '125.26');
  assert.deepEqual(sourceGroups(joined.assets[0]).map(g => g.usd), [125.28, 140, 180]);
  assert.equal(spotProjection(snapshot.apps.spot, newer).values.get(newer.items[0]), '125.28');
  assert.equal(joined.residuals.some(r=>r.id==='spot'),false);
  newer.items[0].quantityRaw='125270000';
  const mismatch=assetOwnership(snapshot,newer,positions,meta);
  assert.equal(mismatch.residuals.find(r=>r.id==='spot')?.usd,125.28);
  assert.equal(mismatch.assets[0].item.valueUsd,'320');
});

test('source venues reconcile raw units above Number precision and retain unpriced legs', () => {
  const {item, ...asset} = assetOwnership(summary, holdings, positions, meta).assets[0];
  const grouped = sourceGroups({ ...asset, item: {...item, quantityRaw: '9007199560020993'}, sources: asset.sources.map((s, index) =>
    index === 1 ? {...s, quantityRaw: '9007199184740993', usd:null} : s) });
  assert.deepEqual(grouped.map(g => g.id), ['spot','meteora','phoenix']);
  assert.equal(grouped[1].quantityRaw, '9007199254740993');
  assert.equal(grouped[1].usd, 70);
  assert.equal(grouped[1].partial, true);
  assert.ok(grouped[1].share > 0.99);
  assert.equal(grouped[1].legs.length,2);
});

test('wallet actions distinguish wrapped SOL, lookalikes and conflicting mint records', () => {
  const wrapped = {...wallet, assetKey:'solana:spl:'+SOL_ADDRESS, mint:SOL_ADDRESS, decimals:9};
  const native = {...wrapped, assetKey:'solana:native:'+SOL_ADDRESS, kind:'native' as const};
  assert.deepEqual(walletActions(wallet,[wallet]), ['swap','move','send','receive']);
  assert.deepEqual(walletActions(wrapped,[wrapped]), ['receive']);
  assert.deepEqual(walletActions(wrapped,[wrapped,native]), ['receive']);
  assert.deepEqual(walletActions(native,[wrapped,native]), ['swap','receive']);
  assert.deepEqual(walletActions(native,[native]), ['swap','move','receive']);
  // With a matching balance row, the Move resolver must accept each advertised prefill.
  for (const items of [[native], [wrapped], [native,wrapped], [wallet]]) {
    for (const item of items) {
      const row = {address:item.mint, decimals:item.decimals, balanceAtomic:item.quantityRaw, name:'SOL', symbol:'SOL'};
      const resolved = resolveWalletTokenPrefill(
        {...item, source:'solana'}, {...holdings,items}, [row],
      );
      assert.equal(walletActions(item,items).includes('move'), resolved === row);
    }
  }
  assert.deepEqual(walletActions(wallet,[wallet,wallet]), []);
  assert.deepEqual(walletActions({...wallet,quantityRaw:'0'},[wallet]), []);
  assert.deepEqual(walletActions({...wallet, decimals:5},[wallet]), []);
  const other = {...wallet, mint:'A'.repeat(32), assetKey:'solana:spl:'+'A'.repeat(32)};
  assert.deepEqual(walletActions(other,[other]), ['swap','move','receive']);
});

test('the display projection retains exact native, wrapped and lookalike rows without borrowing prices', () => {
  const native = { ...wallet, symbol: 'SOL', mint: SOL_ADDRESS, kind: 'native' as const,
    assetKey: 'solana:native:' + SOL_ADDRESS, quantityRaw: '3000000000', decimals: 9, valueUsd: '3' };
  const wrapped = { ...native, kind: 'spl' as const, assetKey: 'solana:spl:' + SOL_ADDRESS,
    quantityRaw: '1000000000', valueUsd: '1' };
  const other = { ...wallet, mint: 'other', assetKey: 'solana:spl:other', symbol: 'SOL', valueUsd: null };
  const items = [wrapped, other, native];
  const original = structuredClone(items);
  const data = { ...holdings, items };
  const snapshot = structuredClone(summary);
  snapshot.apps.spot.valueUsd = 4;
  const marks = spotProjection(snapshot.apps.spot, data);
  assert.deepEqual(Array.from(marks.values.values()), ['1', null, '3']);
  const assets = assetOwnership(snapshot, data, [], new Map()).assets;
  for (const item of items) {
    const row = assets.find(a => a.wallet === item)!;
    assert.equal(row.item.valueUsd, marks.values.get(item));
    assert.equal(row.item.quantityRaw, item.quantityRaw);
  }
  assert.deepEqual(items, original);
});
