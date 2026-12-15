/**
 * useMissingWalletBackfill — the app-open backfill for a missing embedded
 * wallet. new (#1073).
 *
 * An email or Google user whose Privy account holds only one of the two
 * embedded wallets gets the other one silently on the next app open: no
 * sheet, no screen, no error surface. If the attempt fails it is silent and
 * retries on the next app open; if both wallets already exist, no provision
 * call is made at all.
 *
 * Once-per-app-open is a module fact, not component state: WalletSheetProvider
 * mounts this once, but concurrent or repeated mounts in the same session are
 * deduped by `attemptedThisOpen`, which survives remounts because one app open
 * is one JS runtime. A fresh app open is a fresh runtime, so the failed case
 * retries with no extra bookkeeping.
 *
 * Wallet-login (SIWS) users are excluded by `planWalletBackfill` — they never
 * get an embedded Solana wallet.
 */

import { useEffect } from 'react';

import { usePrivyEvmWallet } from '@/features/chain/usePrivyEvmWallet';
import { usePrivyWallet } from '@/hooks/usePrivyWallet';
import { planWalletBackfill } from '@/features/wallet/walletBackfill';

let attemptedThisOpen = false;

/** Test seam: reset the once-per-app-open gate between simulated app opens. */
export function resetMissingWalletBackfillForTests(): void {
  attemptedThisOpen = false;
}

export function useMissingWalletBackfill(onSolanaSetup?: (pending: boolean) => void): void {
  const privy = usePrivyWallet();
  const evm = usePrivyEvmWallet();

  useEffect(() => {
    if (attemptedThisOpen || !privy.isReady) return;
    // Only the restored session belongs to app-open recovery. If signed out,
    // a subsequent OTP login owns setup and must not race a second create.
    attemptedThisOpen = true;
    const plan = planWalletBackfill({
      sessionReady: privy.isPrivyUser,
      authMethod: privy.authMethod,
      hasEmbeddedSolana: privy.address !== null,
      hasEmbeddedEvm: evm.isProvisioned,
    });
    if (plan.length === 0) return;
    void (async () => {
      try {
        for (const chain of plan) {
          if (chain === 'solana') {
            onSolanaSetup?.(true);
            try {
              await privy.waitForWallet();
            } finally {
              onSolanaSetup?.(false);
            }
          } else await evm.provision();
        }
      } catch {
        // Leave manual setup available. The next app open also retries.
      }
    })();
  }, [evm, privy, onSolanaSetup]);
}
