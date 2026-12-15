/**
 * walletBackfill — the email/Google missing-wallet rule for app open, as a
 * pure module. new (#1073).
 *
 * A user who signed in with email or Google ends up with both embedded
 * wallets (Solana and EVM) at sign-in. Accounts created before that rule —
 * and accounts whose setup failed part-way — may still hold only one. This
 * planner says which embedded wallet is missing so the app-open hook
 * (`useWalletBackfill`) can provision it silently, with no screen.
 *
 * External (SIWS) wallet users are deliberately excluded: their Privy account
 * is keyed to the external wallet and must never grow an embedded Solana
 * wallet (Decision D57). They still get EVM only by opening Polymarket.
 *
 * Kept free of React and of every hook import, so the rule is testable
 * without a device.
 */

/** The auth methods allowed to receive a backfill. */
export type BackfillAuthMethod = 'email' | 'google' | 'wallet' | null;

export interface WalletBackfillInput {
  /** Whether Privy has finished restoring an authenticated session. */
  sessionReady: boolean;
  /** How the user signed in. Only email and Google ever qualify. */
  authMethod: BackfillAuthMethod;
  /** An embedded (Privy) Solana wallet exists. */
  hasEmbeddedSolana: boolean;
  /** An embedded (Privy) EVM wallet exists and can sign. */
  hasEmbeddedEvm: boolean;
}

export type WalletBackfillPlan = readonly ('solana' | 'evm')[];

/**
 * Which embedded wallets to backfill on this app open. Empty when nothing
 * applies: no ready session, a wallet-login (SIWS) session, or both wallets
 * already present — in which case no provision call may be made.
 */
export function planWalletBackfill(input: WalletBackfillInput): WalletBackfillPlan {
  if (!input.sessionReady) return [];
  if (input.authMethod !== 'email' && input.authMethod !== 'google') return [];
  const missing: ('solana' | 'evm')[] = [];
  if (!input.hasEmbeddedSolana) missing.push('solana');
  if (!input.hasEmbeddedEvm) missing.push('evm');
  return missing;
}

/** A Polymarket session alone cannot sign a Solana swap. */
export function solanaAccess(input: {
  ready: boolean;
  signedIn: boolean;
  walletLogin: boolean;
  connected: boolean;
  preparing: boolean;
}) {
  if (!input.ready) return { kind: 'restoring', label: 'Restoring account�' } as const;
  if (input.connected) return { kind: 'connected', label: '' } as const;
  if (!input.signedIn) return { kind: 'signedOut', label: 'Connect wallet' } as const;
  if (input.walletLogin) return { kind: 'external', label: 'Reconnect Solana wallet' } as const;
  if (input.preparing) return { kind: 'restoring', label: 'Setting up Solana�' } as const;
  return { kind: 'setup', label: 'Finish Solana setup' } as const;
}
