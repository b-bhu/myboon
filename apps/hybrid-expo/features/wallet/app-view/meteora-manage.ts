/**
 * Meteora Manage context helpers (issue #917) — the pure inputs behind the
 * Wallet's Meteora Manage sheet (the sheet itself is issue #903).
 *
 * `toMeteoraPositionSummary` lifts a `WalletMeteoraPosition` (#867) into the
 * `MeteoraPositionSummary` the position-action adapter takes. The wallet side
 * carries no active bin id, so `activeBinId` stays null; the position's
 * out-of-range flag and the real bin ids carry the range story.
 *
 * `buildMeteoraPrepareContext` pairs a real `meteoraClient.getPool` result
 * (pool plus the freshness the load reported, from useMeteoraPool) with the
 * wallet mapping MeteoraPositionActionSheet.tsx uses — same
 * signAndSendTransaction wrapper, and the pool is passed through as given
 * with no fabricated fields (unlike the market sheet's portfolio-pool
 * stand-in).
 *
 * `manageOutcome` maps the position-action adapter's result onto what the
 * Manage sheet does with it (#1007): only a confirmed action closes the
 * sheet and reloads; a cancelled approval reloads nothing and re-arms the
 * slider on "Retry →"; syncing, partial and submitted reload and lock the
 * slider.
 *
 * Type-only imports keep this file framework-free and runnable under plain
 * tsx.
 */

import type {
  MeteoraFreshness,
  MeteoraPoolDetail,
} from '@myboon/shared/meteora';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import type {
  MeteoraExecuteResult,
  MeteoraPrepareContext,
} from '@/features/meteora/meteora.form';
import type { MeteoraPositionSummary } from '@/features/meteora/meteora.position-actions';
import type { useWallet } from '@/hooks/useWallet';

export function toMeteoraPositionSummary(position: WalletMeteoraPosition): MeteoraPositionSummary {
  return {
    positionAddress: position.address,
    poolAddress: position.poolAddress,
    lowerBinId: position.lowerBinId,
    upperBinId: position.upperBinId,
    activeBinId: null,
    isOutOfRange: position.outOfRange,
  };
}

export function buildMeteoraPrepareContext(
  pool: MeteoraPoolDetail,
  freshness: MeteoraFreshness,
  wallet: ReturnType<typeof useWallet>,
): MeteoraPrepareContext {
  return {
    pool,
    poolFreshness: freshness,
    walletAddress: wallet.address,
    connection: wallet.connection,
    wallet: {
      connected: wallet.connected,
      address: wallet.address,
      source: wallet.source,
      isPreparing: 'isPreparing' in wallet ? wallet.isPreparing : false,
      signAndSendTransaction: typeof wallet.signAndSendTransaction === 'function'
        ? (transaction: unknown) => (
          wallet.signAndSendTransaction as (value: unknown) => Promise<unknown>
        )(transaction)
        : null,
    },
  };
}

/** What the Manage sheet does with an action result (#1007). */
export interface ManageSheetOutcome {
  /** Close the sheet; only a confirmed action says yes. */
  close: boolean;
  /** Reload the wallet lists — something may have changed on chain. */
  reload: boolean;
  /** The adapter's message for the note slot; null only for confirmed. */
  message: string | null;
  /** Keep the slider disabled (syncing, partial, submitted, cancelled). */
  lock: boolean;
}

/**
 * Maps an action result onto the sheet's outcome (#1007). The adapter throws
 * for the real failures, so a returned result is one of five states: only
 * `confirmed` closes the sheet. `cancelled` means the wallet refused before
 * anything signed — the position is unchanged, so no reload, and the sheet's
 * "Retry →" re-arms the slider. `syncing`, `partial` and `submitted` may
 * have changed the position on chain — reload the lists, show the adapter's
 * message, and keep the slider locked so it cannot be swiped a second time.
 */
export function manageOutcome(result: MeteoraExecuteResult): ManageSheetOutcome {
  switch (result.state) {
    case 'confirmed':
      return { close: true, reload: true, message: null, lock: false };
    case 'cancelled':
      return { close: false, reload: false, message: result.message, lock: true };
    case 'syncing':
    case 'partial':
    case 'submitted':
      return { close: false, reload: true, message: result.message, lock: true };
  }
}
