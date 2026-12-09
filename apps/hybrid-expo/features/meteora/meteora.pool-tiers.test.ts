/**
 * Unit tests for the same-pair fee-tier grouping behind the pool rows'
 * ▾ mark (#1089).
 *
 * #1134: the last describe is a source check — it reads the tier-tap push
 * handlers out of the two screens the tiers sheet is opened from and pins
 * the close-before-push order, the same style as
 * features/wallet/components/connect.flow.test.ts.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * Pure — imports only meteora.pool-tiers.ts and the `MeteoraPoolSummary`
 * type. No React Native, no fetching (node:fs/path/url are the source
 * check's readers only).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  capPairTiers,
  hasOtherFeeTiers,
  pairTiersRows,
  poolTierGroups,
  poolTierKey,
  sortPairTiers,
} from './meteora.pool-tiers';

import type { MeteoraPoolSummary, MeteoraTokenSummary } from '@myboon/shared/meteora';

function token(address: string, symbol: string): MeteoraTokenSummary {
  return {
    address,
    symbol,
    name: symbol,
    decimals: 9,
    iconUrl: null,
    verified: true,
  };
}

function pool(
  address: string,
  tokenX: MeteoraTokenSummary,
  tokenY: MeteoraTokenSummary,
  overrides: Partial<MeteoraPoolSummary> = {},
): MeteoraPoolSummary {
  return {
    address,
    pair: `${tokenX.symbol} / ${tokenY.symbol}`,
    tokenX,
    tokenY,
    currentPrice: '1',
    tvlUsd: '100',
    volume24hUsd: '10',
    fees24hUsd: '1',
    feeTvl24hPct: '1',
    windows: {
      '1h': { fees: null, volume: null, feeTvl: null },
      '2h': { fees: null, volume: null, feeTvl: null },
      '4h': { fees: null, volume: null, feeTvl: null },
      '24h': { fees: '1', volume: '10', feeTvl: '1' },
    },
    baseFeePct: '0.2',
    dynamicFeePct: null,
    apr24hPct: '5',
    apy24hPct: '5',
    binStep: 10,
    hasFarm: false,
    tags: [],
    approvedByMeteora: true,
    ...overrides,
  };
}

const SOL = token('So11111111111111111111111111111111111111112', 'SOL');
const USDC = token('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC');

describe('poolTierGroups', () => {
  it('groups pools that share a pair, even when the display names collide (lookalike mints stay apart)', () => {
    const realSol = token('So11111111111111111111111111111111111111112', 'SOL');
    const fakeSol = token('FakeSo1111111111111111111111111111111111111', 'SOL');
    const groups = poolTierGroups([
      pool('p1', realSol, USDC),
      pool('p2', fakeSol, USDC),
    ]);
    assert.equal(groups.size, 2);
  });

  it('is order-independent: X/Y and Y/X are the same pair', () => {
    const a = pool('p1', SOL, USDC);
    const b = pool('p2', USDC, SOL);
    assert.equal(poolTierKey(a), poolTierKey(b));
    const groups = poolTierGroups([a, b]);
    assert.equal(groups.size, 1);
    assert.equal(groups.get(poolTierKey(a))?.length, 2);
  });

  it('keeps first-seen order inside each group', () => {
    const b20 = pool('bin20', SOL, USDC, { binStep: 20 });
    const b1 = pool('bin1', SOL, USDC, { binStep: 1 });
    const b50 = pool('bin50', SOL, USDC, { binStep: 50 });
    const groups = poolTierGroups([b20, b1, b50]);
    assert.deepEqual(
      groups.get(poolTierKey(b20))?.map((p) => p.address),
      ['bin20', 'bin1', 'bin50'],
    );
  });

  it('returns an empty map for an empty list', () => {
    assert.equal(poolTierGroups([]).size, 0);
  });
});

describe('hasOtherFeeTiers', () => {
  it('is true only when the pair has another listed pool (the ▾ mark)', () => {
    const sole = pool('bin1', SOL, USDC);
    const otherTier = pool('bin20', SOL, USDC, { binStep: 20 });
    const unrelated = pool('bin50', token('J1...', 'JUP'), USDC, { binStep: 50 });

    const solo = poolTierGroups([sole, unrelated]);
    assert.equal(hasOtherFeeTiers(sole, solo), false);
    assert.equal(hasOtherFeeTiers(unrelated, solo), false);

    const together = poolTierGroups([sole, otherTier, unrelated]);
    assert.equal(hasOtherFeeTiers(sole, together), true);
    assert.equal(hasOtherFeeTiers(otherTier, together), true);
    assert.equal(hasOtherFeeTiers(unrelated, together), false);
  });

  it('is false for a pool absent from the given groups', () => {
    const lone = pool('bin1', SOL, USDC);
    assert.equal(hasOtherFeeTiers(lone, poolTierGroups([])), false);
  });
});

/** A tiers-sheet row factory: one pair pool with the chosen fee/TVL number. */
function tierPool(
  address: string,
  feeTvl24h: string | null,
  overrides: Partial<MeteoraPoolSummary> = {},
): MeteoraPoolSummary {
  return pool(address, SOL, USDC, {
    baseFeePct: '0.1',
    binStep: 10,
    tvlUsd: '648000',
    windows: {
      '1h': { fees: null, volume: null, feeTvl: null },
      '2h': { fees: null, volume: null, feeTvl: null },
      '4h': { fees: null, volume: null, feeTvl: null },
      '24h': { fees: '13243.07', volume: '35103.4', feeTvl: feeTvl24h },
    },
    ...overrides,
  });
}

describe('sortPairTiers', () => {
  it('orders by the window fee/TVL, highest first — the sheet row order', () => {
    const low = tierPool('low', '0.10');
    const tiny = tierPool('tiny', '0.05');
    const high = tierPool('high', '0.20');
    const unranked = tierPool('unranked', null);
    const malformed = tierPool('malformed', 'not-a-number');
    assert.deepEqual(
      sortPairTiers([low, unranked, high, tiny, malformed], '24h').map((p) => p.address),
      ['high', 'low', 'tiny', 'unranked', 'malformed'],
    );
  });

  it('follows the chosen window, not another one', () => {
    const a = tierPool('a', '0.10', {
      windows: {
        '1h': { fees: null, volume: null, feeTvl: null },
        '2h': { fees: '5', volume: '50', feeTvl: '0.50' },
        '4h': { fees: null, volume: null, feeTvl: null },
        '24h': { fees: '13243.07', volume: '35103.4', feeTvl: '0.10' },
      },
    });
    const b = tierPool('b', '0.20', {
      windows: {
        '1h': { fees: null, volume: null, feeTvl: null },
        '2h': { fees: '1', volume: '10', feeTvl: '0.05' },
        '4h': { fees: null, volume: null, feeTvl: null },
        '24h': { fees: '13243.07', volume: '35103.4', feeTvl: '0.20' },
      },
    });
    assert.deepEqual(sortPairTiers([a, b], '24h').map((p) => p.address), ['b', 'a']);
    assert.deepEqual(sortPairTiers([a, b], '2h').map((p) => p.address), ['a', 'b']);
  });

  it('is stable and does not mutate the input', () => {
    const first = tierPool('first', '0.10');
    const second = tierPool('second', '0.10');
    const input = [first, second];
    assert.deepEqual(sortPairTiers(input, '24h').map((p) => p.address), ['first', 'second']);
    assert.deepEqual(input.map((p) => p.address), ['first', 'second']);
  });
});

describe('capPairTiers', () => {
  it('cuts at 20 without reordering (the shared cap)', () => {
    const many = Array.from({ length: 23 }, (_, index) => tierPool(`tier-${index}`, '0.10'));
    const capped = capPairTiers(many);
    assert.equal(capped.length, 20);
    assert.deepEqual(
      capped.map((p) => p.address),
      many.slice(0, 20).map((p) => p.address),
    );
  });
});

describe('pairTiersRows', () => {
  it('rows arrive in fee/TVL order, capped at 20, with the windowed numbers', () => {
    const pools = Array.from({ length: 25 }, (_, index) =>
      tierPool(`tier-${index}`, `0.${String(99 - index).padStart(2, '0')}`));
    const rows = pairTiersRows(pools, '24h');
    assert.equal(rows.length, 20);
    assert.deepEqual(rows.map((row) => row.address), pools.slice(0, 20).map((p) => p.address));
    assert.equal(rows[0]?.tierLabel, '0.1% · bin 10');
    assert.equal(rows[0]?.fees, '$13.2K');
    assert.equal(rows[0]?.feeTvl, '0.99%');
    assert.equal(rows[0]?.volume, '$35.1K');
    assert.equal(rows[0]?.tvl, '$648.0K');
  });

  it('marks only the open pool "this pool" (pool detail), nothing on Pools', () => {
    const own = tierPool('own', '0.10');
    const other = tierPool('other', '0.20');
    const detailRows = pairTiersRows([own, other], '24h', 'own');
    assert.deepEqual(detailRows.map((row) => row.isCurrent), [false, true]);
    const listRows = pairTiersRows([own, other], '24h');
    assert.equal(listRows.some((row) => row.isCurrent), false);
  });

  it('carries the orange-dot flag for pools the wallet has money in', () => {
    const staked = tierPool('staked', '0.10');
    const plain = tierPool('plain', '0.20');
    const rows = pairTiersRows([staked, plain], '24h', null, new Set(['staked']));
    assert.deepEqual(
      new Map(rows.map((row) => [row.address, row.hasPosition])),
      new Map([['staked', true], ['plain', false]]),
    );
  });

  it('carries the Data API "new" tag — #pools-same-pair\'s "new" row note', () => {
    const fresh = tierPool('fresh', '0.10', { tags: ['new'] });
    const plain = tierPool('plain', '0.20');
    const rows = pairTiersRows([fresh, plain], '24h');
    assert.deepEqual(
      new Map(rows.map((row) => [row.address, row.isNew])),
      new Map([['fresh', true], ['plain', false]]),
    );
  });
});

describe('a tier row\'s tap closes the sheet before the push (#1134)', () => {
  // The tiers sheet's react-native Modal covers every screen the navigator
  // pushes, so a tier-tap push handler that leaves the sheet open shows the
  // user nothing but the unchanged sheet (#1134). Both screens' tier-tap
  // handlers must close their sheet first, then push — the repo's own
  // close-then-push pattern (TokenSheet's `onClose(); router.push(...)`).
  // Each it reads one handler out of its screen source and pins the order.

  const meteoraDir = dirname(fileURLToPath(import.meta.url));

  function screenSource(file: string): string {
    return readFileSync(join(meteoraDir, file), 'utf8');
  }

  /** One handler's source, from its `const` to the next top-level block. */
  function handlerBody(file: string, startNeedle: string, endNeedle: string): string {
    const text = screenSource(file);
    const start = text.indexOf(startNeedle);
    assert.ok(start >= 0, `${file}: ${startNeedle} not found`);
    const end = text.indexOf(endNeedle, start);
    assert.ok(end > start, `${file}: ${endNeedle} not found after ${startNeedle}`);
    return text.slice(start, end);
  }

  function assertClosesThenPushes(file: string, body: string, closeCall: string): void {
    const closeAt = body.indexOf(closeCall);
    assert.ok(closeAt >= 0, `${file}: the tier-tap handler never closes the sheet (${closeCall})`);
    const pushAt = body.indexOf('router.push');
    assert.ok(pushAt >= 0, `${file}: the tier-tap handler never calls router.push`);
    assert.ok(
      closeAt < pushAt,
      `${file}: the sheet must close before router.push, not after`,
    );
  }

  it('MeteoraPoolsScreen: onPressPoolAddress closes the sheet, then pushes', () => {
    const body = handlerBody(
      'MeteoraPoolsScreen.tsx',
      'const onPressPoolAddress',
      'const onToggleRowFavorite',
    );
    assertClosesThenPushes('MeteoraPoolsScreen.tsx', body, 'setTiersPool(null)');
  });

  it('MeteoraPoolPhaseTwoScreen: onOpenTierPool closes the sheet, then pushes', () => {
    const body = handlerBody(
      'MeteoraPoolPhaseTwoScreen.tsx',
      'const onOpenTierPool',
      'useEffect(() => {',
    );
    assertClosesThenPushes('MeteoraPoolPhaseTwoScreen.tsx', body, 'setTiersSheetOpen(false)');
  });
});
