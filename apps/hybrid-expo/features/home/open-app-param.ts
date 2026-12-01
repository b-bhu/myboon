/**
 * #866: the `openApp` route param helper. A market screen's strip returns to
 * Home with `openApp=<app id>`; Home passes the param down to the Wallet,
 * which opens that app's view once (`{ type: 'select', app }` from
 * `walletAppViewReducer`) and clears the param. Only the Wallet's known app
 * ids select; anything else does nothing.
 */

import type { WalletAppViewAction } from '@/features/wallet/app-view.state';

/** The ids the Wallet's app view shell already renders rows for. */
const KNOWN_APP_IDS = ['polymarket', 'phoenix', 'pacifica', 'meteora', 'spot'] as const;

export function openAppSelect(param: string | undefined): WalletAppViewAction | null {
  if (!param) return null;
  const known = KNOWN_APP_IDS.find((id) => id === param);
  return known ? { type: 'select', app: known } : null;
}
