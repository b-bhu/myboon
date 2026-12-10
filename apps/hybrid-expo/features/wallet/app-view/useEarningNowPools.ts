/**
 * Wallet app view — the "Earning now" list under the empty Meteora
 * positions message (issue #1157, design docs/design/meteora.mock.html
 * frame `Your Meteora > empty`, commit 6f2fb95c): the same request the
 * Pools screen makes for its Earning segment (#1090) with the default
 * window (#1091) and the default filters (#1092) — fee/TVL sort, nine
 * pools — wrapped in a small hook, plus the pure row model the wallet
 * list draws (`meteoraToRow`'s identity: title, the fee/bin line from
 * `feeText`/`binText`, and cells 0–3: Fees, Fee/TVL, Vol, TVL).
 *
 * Plain-module helpers first (`earningNowQuery`, `earningNowColumns`,
 * `earningNowRows`) so the unit test runs React-free; `useEarningNowPools`
 * is the thin hook: one listPools call on mount, no retry, failures
 * dropped silently (the issue's contract — a failed list draws nothing,
 * the Browse pools button above it keeps working).
 */

import { useEffect, useState } from 'react';

import { meteoraClient } from '@/features/meteora/meteora.client';
import {
  meteoraDefaultFilters,
  meteoraFilterQueryOptions,
} from '@/features/meteora/meteora.filters';
import { meteoraToRow, METEORA_COLUMNS } from '@/features/meteora/meteora.rows';
import {
  meteoraWindowSort,
  METEORA_DEFAULT_WINDOW,
} from '@/features/meteora/meteora.window';

import type {
  MeteoraPoolQuery,
  MeteoraPoolSummary,
  MeteoraWindow,
} from '@myboon/shared/meteora';
import type { Cell } from '@/features/markets/venue.contract';

/** The list's size (#1157): the Earning segment's first page, nine pools. */
export const EARNING_NOW_SIZE = 9;

/** The exact listPools options the Earning now list runs — the Pools
 * screen's Earning segment at its defaults: fee/TVL sort (highest first)
 * for the default window, and the request options of the default filters
 * (the $100k liquidity floor, every tier, every pool). */
export function earningNowQuery(): MeteoraPoolQuery {
  return {
    page: 1,
    pageSize: EARNING_NOW_SIZE,
    sortBy: meteoraWindowSort(METEORA_DEFAULT_WINDOW, 'feeTvl'),
    window: METEORA_DEFAULT_WINDOW,
    ...meteoraFilterQueryOptions(meteoraDefaultFilters()),
  };
}

/** One column header entry: the label and the sub it names — the window
 * for the three windowed numbers, "now" for TVL (#1091), exactly as the
 * Pools column header labels them. */
export interface EarningNowColumn {
  label: string;
  sub: string;
}

/** The four number columns of the wallet list, in meteoraToRow's cell
 * order — Pool is the lead column and the row draws it directly. */
export function earningNowColumns(
  window: MeteoraWindow = METEORA_DEFAULT_WINDOW,
): readonly EarningNowColumn[] {
  return METEORA_COLUMNS.slice(0, 4).map((column) => ({
    label: column.label,
    sub: column.windowed ? window : 'now',
  }));
}

/** One wallet row: the pair name and the fee/bin line from meteoraToRow
 * (`feeText`, `binText` — no marks: the ▾, "New", Small and Farm are not
 * in this unit), the four numbers cells 0–3 carry for the window (price,
 * base fee, dynamic fee and APY are not shown here), a11y copy and href. */
export interface EarningNowRow {
  address: string;
  title: string;
  feeBinLine: string;
  cells: readonly [Cell, Cell, Cell, Cell];
  a11yLabel: string;
  href: string;
}

export function earningNowRows(
  pools: readonly MeteoraPoolSummary[],
): EarningNowRow[] {
  return pools.map((pool) => {
    const row = meteoraToRow(pool, new Map(), {}, METEORA_DEFAULT_WINDOW);
    return {
      address: pool.address,
      title: row.title,
      feeBinLine: `${row.feeText} · ${row.binText}`,
      cells: [row.cells[0], row.cells[1], row.cells[2], row.cells[3]],
      a11yLabel: row.a11yLabel,
      href: row.href,
    };
  });
}

/** The list's state: `pools` null until the first good load (loading or
 * failed — nothing may draw under the button either way), an array once
 * it succeeded (possibly empty — then the headers hide too). */
export interface EarningNowState {
  pools: MeteoraPoolSummary[] | null;
  failed: boolean;
}

/** One listPools request for the Earning now list, on mount. A failure
 * sets `failed` and draws nothing (no error surface, per the issue); a
 * superseded or cancelled call never writes state. */
export function useEarningNowPools(): EarningNowState {
  const [state, setState] = useState<EarningNowState>({ pools: null, failed: false });

  useEffect(() => {
    let cancelled = false;
    meteoraClient
      .listPools(earningNowQuery())
      .then((result) => {
        if (!cancelled) setState({ pools: result.data.items, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ pools: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
