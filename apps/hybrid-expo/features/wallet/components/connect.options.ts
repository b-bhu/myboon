/**
 * connect.options — which connection options a chain offers.
 *
 * Kept apart from `ConnectionSheet.tsx` so the rule is testable without loading
 * React Native, and so the answer to "why is there no wallet row on EVM?" lives
 * in one readable place.
 *
 * The list is *derived* from `CHAIN_BACKENDS`, which already encodes that Mobile
 * Wallet Adapter is Solana-only by specification. Adding an external EVM
 * transport later means changing the capability table and `BACKEND_OPTIONS` —
 * not the sheet.
 *
 * Model: docs/modules/wallet/specs/wallet_connectivity.md ("The connection modal")
 */

import { CHAIN_BACKENDS, type Chain, type WalletBackend } from '@/features/chain/chain.contract';

/**
 * A row the user can tap. `email` and `google` are two auth methods that both
 * land on the same Privy embedded wallet — which is why Privy is two rows, not
 * one.
 *
 * Passkey was a third; it is disabled in the Privy dashboard, so offering it
 * would fail at the point of tapping.
 */
export type ConnectOption = 'external_wallet' | 'email' | 'google';

/** Which options each backend contributes. */
export const BACKEND_OPTIONS: Record<WalletBackend, readonly ConnectOption[]> = {
  privy_embedded: ['email', 'google'],
  external_mwa: ['external_wallet'],
};

/** Stable display order, independent of backend resolution preference. */
const OPTION_ORDER: readonly ConnectOption[] = ['email', 'google', 'external_wallet'];

/**
 * Options offered for a chain.
 *
 * Solana -> email + Google + external wallet. EVM -> email + Google, because
 * `CHAIN_BACKENDS.evm` contains no `external_mwa`. The EVM case drops the wallet
 * row and nothing else.
 */
export function availableOptions(chain: Chain): readonly ConnectOption[] {
  const offered = new Set<ConnectOption>();
  for (const backend of CHAIN_BACKENDS[chain]) {
    for (const option of BACKEND_OPTIONS[backend]) offered.add(option);
  }
  return OPTION_ORDER.filter((option) => offered.has(option));
}

/**
 * Options the entry step offers when there is no Privy session (#1079).
 *
 * The backend-derived list plus the Sign-In With Solana row: signed out, the
 * external wallet can *sign in* — it becomes the Privy account — so the wallet
 * row stands alongside email and Google on every sheet the Polymarket gates
 * open, including `'evm'`. `CHAIN_BACKENDS` and `availableOptions` are
 * untouched: no external EVM transport exists, `external_mwa` still cannot
 * reach EVM, and the wallet row stays out of every signed-in `'evm'` sheet.
 */
export function signedOutEntryOptions(chain: Chain): readonly ConnectOption[] {
  const offered = new Set<ConnectOption>(availableOptions(chain));
  offered.add('external_wallet');
  return OPTION_ORDER.filter((option) => offered.has(option));
}
