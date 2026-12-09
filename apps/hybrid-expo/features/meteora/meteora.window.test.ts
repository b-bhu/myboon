/**
 * Unit tests for the Pools window logic (#1091).
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * React-free, react-native-free — imports only meteora.window.ts and the
 * MeteoraPoolSortKey type from meteora.rows.ts. The #1109 width checks
 * source-scan the two popover component files as plain text (no import).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  meteoraWindowSort,
  METEORA_DEFAULT_WINDOW,
  METEORA_WINDOWS,
  METEORA_WINDOW_HELP,
  METEORA_WINDOW_POPOVER_WIDTH,
} from './meteora.window';

describe('METEORA_WINDOWS', () => {
  it('offers 1h, 2h, 4h and 24h in the mock popover order', () => {
    assert.deepEqual(METEORA_WINDOWS, ['1h', '2h', '4h', '24h']);
  });

  it('defaults to 24h (decided 8 Dec 2026), which is one of the offered windows', () => {
    assert.equal(METEORA_DEFAULT_WINDOW, '24h');
    assert.ok(METEORA_WINDOWS.includes(METEORA_DEFAULT_WINDOW));
  });
});

describe('METEORA_WINDOW_HELP', () => {
  it('is the popover copy, verbatim from the mock frame', () => {
    assert.equal(
      METEORA_WINDOW_HELP,
      'Fees, fee/TVL and volume use this window. TVL is always current.',
    );
  });
});

describe('METEORA_WINDOW_POPOVER_WIDTH', () => {
  // The two screens that draw the window popover (#1109): Pools and pool
  // detail share one width, fitted to the popover's content.
  const POPOVER_SOURCES = [
    path.join(__dirname, 'components/MeteoraPoolsHeader.tsx'),
    path.join(__dirname, 'MeteoraPoolPhaseTwoScreen.tsx'),
  ];

  it('is the content-fitted width chosen over the wider mock frame', () => {
    assert.equal(METEORA_WINDOW_POPOVER_WIDTH, 112);
  });

  it('sets styles.windowPopover on both screens; no hardcoded wider width or stale comment remains', () => {
    for (const file of POPOVER_SOURCES) {
      const source = readFileSync(file, 'utf8');
      assert.ok(
        source.includes('METEORA_WINDOW_POPOVER_WIDTH'),
        `${file} must use the shared METEORA_WINDOW_POPOVER_WIDTH`,
      );
      assert.ok(
        /windowPopover:\s*\{[^}]*width:\s*METEORA_WINDOW_POPOVER_WIDTH/.test(source),
        `${file} must set styles.windowPopover's width to METEORA_WINDOW_POPOVER_WIDTH`,
      );
      assert.ok(
        !source.includes('176'),
        `${file} must not keep the wider hardcoded width or its comments`,
      );
    }
  });
});

describe('meteoraWindowSort', () => {
  // The full table: every offered window × every column, against the keys
  // verified live on the pools endpoint (9 Dec 2026).
  const EXPECTED = {
    '1h': { fees: 'fee_1h:desc', feeTvl: 'fee_tvl_ratio_1h:desc', volume: 'volume_1h:desc', tvl: 'tvl:desc' },
    '2h': { fees: 'fee_2h:desc', feeTvl: 'fee_tvl_ratio_2h:desc', volume: 'volume_2h:desc', tvl: 'tvl:desc' },
    '4h': { fees: 'fee_4h:desc', feeTvl: 'fee_tvl_ratio_4h:desc', volume: 'volume_4h:desc', tvl: 'tvl:desc' },
    '24h': { fees: 'fee_24h:desc', feeTvl: 'fee_tvl_ratio_24h:desc', volume: 'volume_24h:desc', tvl: 'tvl:desc' },
  } as const;

  for (const window of METEORA_WINDOWS) {
    it(`maps every column for the ${window} window to its server sort`, () => {
      assert.equal(meteoraWindowSort(window, 'fees'), EXPECTED[window].fees);
      assert.equal(meteoraWindowSort(window, 'feeTvl'), EXPECTED[window].feeTvl);
      assert.equal(meteoraWindowSort(window, 'volume'), EXPECTED[window].volume);
      assert.equal(meteoraWindowSort(window, 'tvl'), EXPECTED[window].tvl);
    });
  }

  it('sorts the default window by 24h keys (the list never re-sorts on the phone)', () => {
    assert.equal(meteoraWindowSort(METEORA_DEFAULT_WINDOW, 'feeTvl'), 'fee_tvl_ratio_24h:desc');
  });

  it('keeps the TVL sort independent of the window (TVL is always current)', () => {
    const tvlSorts = METEORA_WINDOWS.map((window) => meteoraWindowSort(window, 'tvl'));
    assert.deepEqual(tvlSorts, ['tvl:desc', 'tvl:desc', 'tvl:desc', 'tvl:desc']);
  });

  it('keeps a different server key per window for the windowed columns', () => {
    const feeSorts = METEORA_WINDOWS.map((window) => meteoraWindowSort(window, 'fees'));
    assert.equal(new Set(feeSorts).size, METEORA_WINDOWS.length);
  });
});
