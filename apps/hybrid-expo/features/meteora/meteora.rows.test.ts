/**
 * Unit tests for Meteora's pure row logic.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * React-free, react-native-free — imports only meteora.rows.ts, the
 * `MeteoraPoolSummary` type (type-only) and lib/format.ts (via
 * meteora.rows.ts). Does NOT import meteora.adapter.ts or
 * lib/token-identity.ts's React hook surface — only the pure `mintRef`
 * helper via meteora.rows.ts.
 *
 * Theme expectations use the shared pure MyBoon tokens rather than a
 * component import or a duplicate feature palette.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { formatApyPct, METEORA_COLUMNS, METEORA_THEME, meteoraToRow } from './meteora.rows';
import { DEFAULT_MARKET_LIST_THEME } from '@/features/markets/venue.theme';
import { tokens } from '@/theme/tokens';

import type { MeteoraPoolSummary, MeteoraTokenSummary } from '@myboon/shared/meteora';
import type { TokenIdentity } from '@/lib/token-identity';

function token(overrides: Partial<MeteoraTokenSummary> = {}): MeteoraTokenSummary {
  return {
    address: 'So11111111111111111111111111111111111111112',
    symbol: 'SOL',
    name: 'Wrapped SOL',
    decimals: 9,
    iconUrl: 'https://meteora.cdn/sol.png',
    verified: true,
    ...overrides,
  };
}

function pool(overrides: Partial<MeteoraPoolSummary> = {}): MeteoraPoolSummary {
  return {
    address: 'PoolAddress111111111111111111111111111111',
    pair: 'SOL / USDC',
    tokenX: token(),
    tokenY: token({ address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', iconUrl: null }),
    currentPrice: '150.25',
    tvlUsd: '450000',
    volume24hUsd: '88000',
    fees24hUsd: '1200',
    feeTvl24hPct: '0.26',
    // Distinct numbers per window so the row's windowed cells prove which
    // window was read; the 24h entries match the fields above.
    windows: {
      '1h': { fees: '12', volume: '12000', feeTvl: '0.12' },
      '2h': { fees: '23', volume: '23000', feeTvl: '0.23' },
      '4h': { fees: '45', volume: '45000', feeTvl: '0.45' },
      '24h': { fees: '1200', volume: '88000', feeTvl: '0.26' },
    },
    baseFeePct: '0.25',
    dynamicFeePct: '0.01',
    apr24hPct: '12.5',
    apy24hPct: '13.3',
    binStep: 20,
    hasFarm: false,
    tags: [],
    approvedByMeteora: true,
    ...overrides,
  };
}

function identity(overrides: Partial<TokenIdentity> = {}): TokenIdentity {
  return {
    key: 'mint:So11111111111111111111111111111111111111112',
    assetId: 'sol',
    symbol: 'SOL',
    name: 'Solana',
    iconUrl: '/tokens/icon/sol',
    decimals: 9,
    mint: 'So11111111111111111111111111111111111111112',
    verified: true,
    category: 'crypto',
    fallbackLetter: 'S',
    source: 'snapshot',
    ...overrides,
  };
}

describe('meteoraToRow', () => {
  it('builds a pair row with a full identity map (identity-tier fallback)', () => {
    const p = pool();
    const identities = new Map([
      ['mint:So11111111111111111111111111111111111111112', identity()],
    ]);
    const row = meteoraToRow(p, identities);

    assert.equal(row.key, p.address);
    assert.equal(row.title, 'SOL / USDC');
    assert.equal(row.href, `/markets/meteora/${p.address}`);
    assert.equal(row.lead.kind, 'pair');
    if (row.lead.kind === 'pair') {
      assert.equal(row.lead.x.identityRef, 'mint:So11111111111111111111111111111111111111112');
      assert.equal(row.lead.x.letter, 'S');
      assert.equal(row.lead.x.tint, tokens.colors.textDim);
      assert.equal(row.lead.y.tint, tokens.colors.accent);
    }
  });

  it('builds a pair row with an empty identity map (Meteora-icon / letter fallback tier)', () => {
    const p = pool();
    const row = meteoraToRow(p, new Map());
    assert.equal(row.lead.kind, 'pair');
    if (row.lead.kind === 'pair') {
      // Meteora keeps its own icon as second-tier fallback (risk note in the PRD).
      assert.equal(row.lead.x.venueIconUrl, 'https://meteora.cdn/sol.png');
      assert.equal(row.lead.x.letter, 'S');
      // tokenY has no venue icon in this fixture — letter fallback from symbol.
      assert.equal(row.lead.y.venueIconUrl, null);
      assert.equal(row.lead.y.letter, 'U');
    }
  });

  it('always produces exactly 8 cells in sliding order (Fees, Fee/TVL, Vol, TVL, Price, Base fee, Dyn. fee, Volatility)', () => {
    const row = meteoraToRow(pool(), new Map());
    assert.deepEqual(
      row.cells.map((cell) => cell.text),
      ['$1.2K', '0.26%', '$88.0K', '$450.0K', '$150.250', '0.25%', '0.01%', '—'],
    );
    assert.deepEqual(
      row.cells.map((cell) => cell.width),
      [50, 52, 46, 46, 62, 62, 62, 62],
    );
  });

  it('renders Vol and TVL dim and keeps Fees and Fee/TVL on the strong tone (the mock ledger look)', () => {
    const row = meteoraToRow(pool(), new Map());
    assert.equal(row.cells[0].tone, undefined);
    assert.equal(row.cells[1].tone, undefined);
    assert.equal(row.cells[2].tone, 'dim');
    assert.equal(row.cells[3].tone, 'dim');
    // #1112: the display-only columns ride the same dim tone.
    assert.deepEqual(row.cells.slice(4).map((cell) => cell.tone), ['dim', 'dim', 'dim', 'dim']);
  });

  it('always produces a non-empty a11yLabel naming both lines and all four numbers', () => {
    const row = meteoraToRow(pool(), new Map());
    assert.ok(row.a11yLabel.length > 0);
    assert.match(row.a11yLabel, /^Open SOL USDC Meteora pool\./);
    assert.match(row.a11yLabel, /0\.25% base fee, bin step 20\./);
    assert.match(row.a11yLabel, /fees in the last 24h/);
    assert.match(row.a11yLabel, /0\.26% of liquidity earned in fees in the last 24h\./);
    assert.match(row.a11yLabel, /total liquidity/);
    assert.match(row.a11yLabel, /volume in the last 24h/);
  });

  it('subtitle is "fee % · bin step" with the Farm suffix only when hasFarm is true', () => {
    const row = meteoraToRow(pool({ hasFarm: true }), new Map());
    assert.equal(row.subtitle, '0.25% · bin 20 · Farm');
    assert.doesNotMatch(meteoraToRow(pool({ hasFarm: false }), new Map()).subtitle ?? '', /Farm/);
  });

  it('shows the New word only when the pool is tagged `new` (case-insensitive)', () => {
    assert.equal(meteoraToRow(pool({ tags: ['new'] }), new Map()).isNew, true);
    assert.equal(meteoraToRow(pool({ tags: ['New', 'farm'] }), new Map()).isNew, true);
    assert.equal(meteoraToRow(pool({ tags: ['farm', 'premium'] }), new Map()).isNew, false);
    assert.equal(meteoraToRow(pool(), new Map()).isNew, false);
  });

  it('carries the position dot and tier marks the screen passes in', () => {
    const plain = meteoraToRow(pool(), new Map());
    assert.equal(plain.hasPosition, false);
    assert.equal(plain.hasOtherTiers, false);
    assert.doesNotMatch(plain.a11yLabel, /open position|Other fee tiers/);

    const marked = meteoraToRow(pool(), new Map(), { hasPosition: true, hasOtherTiers: true });
    assert.equal(marked.hasPosition, true);
    assert.equal(marked.hasOtherTiers, true);
    assert.match(marked.a11yLabel, /open position in this pool/);
    assert.match(marked.a11yLabel, /Other fee tiers of this pair exist/);
  });

  it('formats the Fee/TVL cell from the window and skips it in a11y when the API sends no value', () => {
    const row = meteoraToRow(pool(), new Map(), {}, '24h');
    assert.equal(row.cells[1].text, '0.26%');
    assert.match(row.a11yLabel, /0\.26% of liquidity earned in fees/);

    const withoutFeeTvl = meteoraToRow(
      pool({ windows: { ...pool().windows, '24h': { fees: '1200', volume: '88000', feeTvl: null } } }),
      new Map(),
      {},
      '24h',
    );
    assert.equal(withoutFeeTvl.cells[1].text, '—');
    assert.doesNotMatch(withoutFeeTvl.a11yLabel, /of liquidity earned in fees/);
  });

  it('defaults to the 24h window when the caller passes none (existing callers)', () => {
    assert.deepEqual(
      meteoraToRow(pool(), new Map()).cells.slice(0, 4).map((cell) => cell.text),
      ['$1.2K', '0.26%', '$88.0K', '$450.0K'],
    );
  });

  it('reads the chosen window: every windowed cell follows it and the display-only cells ignore it', () => {
    const row = meteoraToRow(pool(), new Map(), {}, '1h');
    assert.deepEqual(
      row.cells.slice(0, 4).map((cell) => cell.text),
      ['$12.00', '0.12%', '$12.0K', '$450.0K'],
    );
    // Price, Base fee, Dyn. fee and Volatility are now-value columns: unaffected.
    assert.deepEqual(
      row.cells.slice(4).map((cell) => cell.text),
      ['$150.250', '0.25%', '0.01%', '—'],
    );
    assert.match(row.a11yLabel, /\$12\.00 US dollars fees in the last 1h\./);
    assert.match(row.a11yLabel, /0\.12% of liquidity earned in fees in the last 1h\./);
    assert.match(row.a11yLabel, /\$12,000\.00 US dollars volume in the last 1h\./);
  });

  it('switching 24h → 2h → 24h never mixes windows in one row', () => {
    const at24h = meteoraToRow(pool(), new Map(), {}, '24h');
    const at2h = meteoraToRow(pool(), new Map(), {}, '2h');
    const back = meteoraToRow(pool(), new Map(), {}, '24h');
    assert.deepEqual(
      at2h.cells.slice(0, 4).map((cell) => cell.text),
      ['$23.00', '0.23%', '$23.0K', '$450.0K'],
    );
    assert.deepEqual(at24h.cells, back.cells);
    assert.notDeepEqual(at24h.cells.map((cell) => cell.text), at2h.cells.map((cell) => cell.text));
  });
});

describe('METEORA_THEME', () => {
  it('uses the shared MyBoon market palette', () => {
    assert.deepEqual(METEORA_THEME, DEFAULT_MARKET_LIST_THEME);
  });
});

describe('METEORA_COLUMNS', () => {
  it('is the eight-column sliding table; the first four carry the window and only TVL is current', () => {
    assert.equal(meteoraToRow(pool(), new Map()).cells.length, 8);
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.key),
      ['fees', 'feeTvl', 'volume', 'tvl', 'price', 'baseFee', 'dynamicFee', 'volatility'],
    );
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.label),
      ['Fees', 'Fee/TVL', 'Vol', 'TVL', 'Price', 'Base fee', 'Dyn. fee', 'Volatility'],
    );
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.windowed),
      [true, true, true, false, false, false, false, false],
    );
    // The generic registry's metric stays on the first four; the sliding
    // table's own 62 dp column width is what the last four carry.
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.width),
      [50, 52, 46, 46, 62, 62, 62, 62],
    );
  });

  it('names the window in the headers, static sub-labels on the display-only columns', () => {
    // The windowed header title is the CHOSEN window (the component renders
    // it); TVL is always "now". #1112's display-only columns carry the
    // mock's static sub-labels.
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.sub),
      [undefined, undefined, undefined, undefined, 'now', 'fixed', 'now', '24h'],
    );
  });

  it('only the first four are sortable keys; Price, Base fee, Dyn. fee and Volatility do nothing', () => {
    assert.deepEqual(
      METEORA_COLUMNS.filter((column) => column.sortable).map((column) => column.key),
      ['fees', 'feeTvl', 'volume', 'tvl'],
    );
    assert.deepEqual(
      METEORA_COLUMNS.filter((column) => !column.sortable).map((column) => column.key),
      ['price', 'baseFee', 'dynamicFee', 'volatility'],
    );
  });
});

describe('formatApyPct (#1112)', () => {
  it('formats the yearly APY as a percent like the fee column', () => {
    assert.equal(formatApyPct('13.3'), '13.3%');
    assert.equal(formatApyPct('0.04'), '0.04%');
    assert.equal(formatApyPct('9999'), '9999%');
  });

  it('caps above 9,999% at ">9,999%"', () => {
    assert.equal(formatApyPct('10000'), '>9,999%');
    assert.equal(formatApyPct('9999.01'), '>9,999%');
    assert.equal(formatApyPct('1234567'), '>9,999%');
  });

  it('renders the shared no-data glyph for missing or malformed values', () => {
    assert.equal(formatApyPct(null), '—');
    assert.equal(formatApyPct(undefined), '—');
    assert.equal(formatApyPct(''), '—');
    assert.equal(formatApyPct('not-a-number'), '—');
  });

  it('volatility stays unavailable even when APY exists', () => {
    assert.equal(meteoraToRow(pool({ apy24hPct: '45000' }), new Map()).cells[7].text, '—');
    assert.equal(meteoraToRow(pool({ apy24hPct: null }), new Map()).cells[7].text, '—');
  });

  it('every display-only cell falls back to "—" when the value is missing', () => {
    const row = meteoraToRow(
      pool({ currentPrice: null, baseFeePct: null, dynamicFeePct: null, apy24hPct: null }),
      new Map(),
    );
    assert.deepEqual(
      row.cells.slice(4).map((cell) => cell.text),
      ['—', '—', '—', '—'],
    );
  });
});

describe('identity reaches the lead (regression)', () => {
  // The bug this guards: meteoraToRow looked identities up, used them for the
  // fallback LETTER, and then dropped them — so the row model carried no icon
  // URL at all and every pool rendered a letter box even though the server had
  // resolved a real icon. Meteora's own API has no icon field, so identity is
  // the ONLY icon source a pool row has; losing it here loses it entirely.
  it('carries identityIconUrl for both legs when identities resolve', () => {
    const p = pool();
    const identities = new Map([
      [`mint:${p.tokenX.address}`, identity({ iconUrl: '/tokens/icon/mint/x-mint' })],
      [`mint:${p.tokenY.address}`, identity({ iconUrl: '/tokens/icon/mint/y-mint' })],
    ]);
    const row = meteoraToRow(p, identities);
    assert.equal(row.lead.kind, 'pair');
    if (row.lead.kind !== 'pair') return;
    assert.equal(row.lead.x.identityIconUrl, '/tokens/icon/mint/x-mint');
    assert.equal(row.lead.y.identityIconUrl, '/tokens/icon/mint/y-mint');
  });

  it('leaves identityIconUrl null when nothing resolved, so the letter box shows', () => {
    const row = meteoraToRow(pool(), new Map());
    assert.equal(row.lead.kind, 'pair');
    if (row.lead.kind !== 'pair') return;
    assert.equal(row.lead.x.identityIconUrl, null);
    assert.equal(row.lead.y.identityIconUrl, null);
  });
});

import { sortDiscoveryPools } from './meteora.rows';
it('orders values numerically with stable address ties and missing last', () => {
  const items = ['2', null, '10', '2'].map((tvlUsd, i) => pool({ address: 'dbca'[i], tvlUsd }));
  for (const ascending of [true, false]) {
    assert.equal(sortDiscoveryPools(items, 'tvl', '24h', ascending).map(x => x.address).join(''),
      ascending ? 'adcb' : 'cadb');
  }
});
