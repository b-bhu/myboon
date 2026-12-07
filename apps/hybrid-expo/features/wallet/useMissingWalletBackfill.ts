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

export function useMissingWalletBackfill(): void {
  const privy = usePrivyWallet();
  const evm = usePrivyEvmWallet();

  useEffect(() => {
    if (attemptedThisOpen) return;
    const plan = planWalletBackfill({
      sessionReady: privy.isPrivyUser,
      authMethod: privy.authMethod,
      hasEmbeddedSolana: privy.address !== null,
      hasEmbeddedEvm: evm.isProvisioned,
    });
    if (plan.length === 0) return;
    // Claimed before the work starts, success or failure: at most one attempt
    // per app open, whichever mounts won the race.
    attemptedThisOpen = true;
    void (async () => {
      try {
        for (const chain of plan) {
          if (chain === 'solana') await privy.waitForWallet();
          else await evm.provision();
        }
      } catch {
        // Silent by design: no sheet, no screen. The next app open retries.
      }
    })();
  }, [evm, privy]);
}
