/**
 * movePanelLists — the Move panel's per-side content (issue #813).
 *
 * One pure function answers "what does a From/To column show for this chain":
 * for Solana the Chain rows are the Spot tokens of the wallet summary and the
 * Apps rows are the Solana apps whose summary slot is `ok` (Phoenix, Pacifica,
 * Meteora); for Base — the applied decision A — empty rows and the connected
 * EVM address until a Base balance source exists. It deliberately does not
 * read useEvmBalance (Polygon USDC only, one USD number). Plain module, no
 * React: unit-tested with tsx --test (move-panel-lists.test.ts).
 */

import type { WalletSummary } from '@myboon/shared/wallet-summary';

/** A Move dial chain: launch scope is Solana and Base only (#813). */
export type MovePanelChain = 'solana' | 'base';

/**
 * One row of a Move side list, shaped like PairPanel's PairAssetOption. Chain
 * rows use the token mint as id; Apps rows use the app key as id.
 */
export interface MovePanelRow {
  id: string;
  name: string;
  iconUri: string | null;
}

export interface MovePanelSide {
  /** Chain list rows: the Spot tokens for Solana; always empty for Base. */
  chainRows: MovePanelRow[];
  /** Apps list rows: the `ok` Solana apps for Solana; always empty for Base. */
  appRows: MovePanelRow[];
  /** Base: the EVM address, null while missing or before the summary arrives. */
  address: string | null;
}

/** The Solana apps with a wallet summary slot, in the issue's fixed order
 * (#813's lists and #820's prefill targets both derive from this). */
export const SOLANA_APPS = ['phoenix', 'pacifica', 'meteora'] as const;

const SOLANA_APP_NAMES: Record<(typeof SOLANA_APPS)[number], string> = {
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
  meteora: 'Meteora',
};

export function movePanelLists(summary: WalletSummary | null, chain: MovePanelChain): MovePanelSide {
  if (chain === 'base') {
    // Decision A: the side shows the connected Base / EVM address and no
    // token or app rows until a Base balance source exists.
    return { chainRows: [], appRows: [], address: summary?.evm ?? null };
  }
  // Loading, or the Spot slot is not `ok`: the Chain list is empty (no spinner
  // in this issue). Same symbol fallback as the Spot token list (#844).
  const spot = summary?.apps.spot;
  const chainRows: MovePanelRow[] = spot && spot.status === 'ok' && spot.summary
    ? spot.summary.tokens.map((token) => ({
        id: token.mint,
        name: token.symbol ?? token.mint.slice(0, 4),
        iconUri: token.iconUrl,
      }))
    : [];
  // Apps not connected (or failed) show nothing.
  const appRows: MovePanelRow[] = SOLANA_APPS
    .filter((app) => summary?.apps[app]?.status === 'ok')
    .map((app) => ({ id: app, name: SOLANA_APP_NAMES[app], iconUri: null }));
  return { chainRows, appRows, address: null };
}
