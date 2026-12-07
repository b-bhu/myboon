/**
 * polymarketConnect — the entry rule for every Polymarket setup control,
 * as a pure module. new (#1073).
 *
 * A signed-in Privy user (email, Google or SIWS wallet-login) who taps a
 * Polymarket setup control gets an EVM wallet provisioned on that same
 * account — `poly.connectSigner()` runs `evm.provision()` — and is never
 * shown the email/Google connection sheet for it. Only a user with no Privy
 * session at all still reaches the sheet, which stays the email and Google
 * entry. The failed-provision Alert copy lives here so all entry points and
 * the tests share one source.
 *
 * Kept free of React, so the rule is testable without a device. The screens
 * (`PolymarketMarketDetailScreen`, `PolymarketSportDetailScreen`,
 * `app/markets/polymarket/updown` and `usePolymarketAccountSetup`) feed it
 * their own state and act on the plan.
 */

export type PolymarketEntryPlan =
  /** An EVM signer exists — the normal Polymarket enable path continues. */
  | { kind: 'signer_ready' }
  /** Signed in with no signer — connect one silently on the same account. */
  | { kind: 'connect_signer' }
  /** No Privy session — the email/Google connection sheet is the entry. */
  | { kind: 'open_sheet' };

/**
 * One rule for every Polymarket entry point (#1073): a signed-in user never
 * reaches the email sheet from Polymarket — the wallet joins their existing
 * Privy account. The sheet stays for users who are not signed in at all.
 */
export function planPolymarketEntry(input: {
  hasSigner: boolean;
  isPrivyUser: boolean;
}): PolymarketEntryPlan {
  if (input.hasSigner) return { kind: 'signer_ready' };
  return input.isPrivyUser ? { kind: 'connect_signer' } : { kind: 'open_sheet' };
}

/**
 * A failed EVM provision on the signed-in Polymarket path shows exactly this
 * Alert — no email sheet — and tapping the same control again retries.
 */
export const POLYMARKET_PROVISION_ERROR = {
  title: "Couldn't create your Polymarket wallet",
  body: 'Try again in a moment.',
} as const;
