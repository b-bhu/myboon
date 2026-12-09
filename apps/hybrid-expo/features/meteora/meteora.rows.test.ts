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

import { METEORA_COLUMNS, METEORA_THEME, meteoraToRow } from './meteora.rows';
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

  it('always produces exactly 4 cells in the mock column order (Fees, Fee/TVL, Vol, TVL)', () => {
    const row = meteoraToRow(pool(), new Map());
    assert.deepEqual(
      row.cells.map((cell) => cell.text),
      ['$1.2K', '0.26%', '$88.0K', '$450.0K'],
    );
    assert.deepEqual(
      row.cells.map((cell) => cell.width),
      [50, 52, 46, 46],
    );
  });

  it('renders Vol and TVL dim and keeps Fees and Fee/TVL on the strong tone (the mock ledger look)', () => {
    const row = meteoraToRow(pool(), new Map());
    assert.equal(row.cells[0].tone, undefined);
    assert.equal(row.cells[1].tone, undefined);
    assert.equal(row.cells[2].tone, 'dim');
    assert.equal(row.cells[3].tone, 'dim');
  });

  it('always produces a non-empty a11yLabel naming both lines and all four numbers', () => {
    const row = meteoraToRow(pool(), new Map());
    assert.ok(row.a11yLabel.length > 0);
    assert.match(row.a11yLabel, /^Open SOL USDC Meteora pool\./);
    assert.match(row.a11yLabel, /0\.25% base fee, bin step 20\./);
    assert.match(row.a11yLabel, /fees in 24 hours/);
    assert.match(row.a11yLabel, /0\.26% of liquidity earned in fees in 24 hours\./);
    assert.match(row.a11yLabel, /total liquidity/);
    assert.match(row.a11yLabel, /volume in 24 hours/);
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

  it('formats the Fee/TVL cell from feeTvl24hPct and skips it in a11y when the API sends no value', () => {
    const row = meteoraToRow(pool({ feeTvl24hPct: '4.37' }), new Map());
    assert.equal(row.cells[1].text, '4.37%');
    assert.match(row.a11yLabel, /4\.37% of liquidity earned in fees/);

    const withoutFeeTvl = meteoraToRow(pool({ feeTvl24hPct: null }), new Map());
    assert.equal(withoutFeeTvl.cells[1].text, '—');
    assert.doesNotMatch(withoutFeeTvl.a11yLabel, /of liquidity earned in fees/);
  });
});

describe('METEORA_THEME', () => {
  it('uses the shared MyBoon market palette', () => {
    assert.deepEqual(METEORA_THEME, DEFAULT_MARKET_LIST_THEME);
  });
});

describe('METEORA_COLUMNS', () => {
  it('is the four-column ledger with window labels; only TVL says "now"', () => {
    assert.equal(meteoraToRow(pool(), new Map()).cells.length, 4);
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.key),
      ['fees', 'feeTvl', 'volume', 'tvl'],
    );
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.label),
      ['Fees', 'Fee/TVL', 'Vol', 'TVL'],
    );
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.window),
      ['24h', '24h', '24h', 'now'],
    );
    assert.deepEqual(
      METEORA_COLUMNS.map((column) => column.width),
      [50, 52, 46, 46],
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
