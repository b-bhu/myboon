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
 * `manageDollarLine` and `manageSwipeLabel` (#1158) are the one dim dollar
 * line under the option row and the swipe's what-it-will-do label. The
 * claim-and-close amount is the position's value alone — the fees and the
 * deposit are named in the words and are never added into the number.
 *
 * The value imports are plain modules (lib/format, meteora-top — no React,
 * no native), so this file stays framework-free and runnable under plain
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
import { NO_DATA } from '@/lib/format';
import { usd } from './meteora-top';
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

/** The Manage sheet's three options, in display order (#1158). */
export type ManageOption = 'claim' | 'remove' | 'close';

/** The dollar line's inputs: position fees, the owning pool's value, the preset in percent. */
export interface ManageDollarInputs {
  /** The position's `poolUnclaimedFeesUsd`; null when unknown. */
  feesUsd: number | null;
  /** The owning pool's `valueUsd`; null when unknown. */
  valueUsd: number | null;
  /** The Remove preset in percent (100 is "Max"); ignored outside Remove. */
  preset: number;
}

/**
 * The one dim dollar line under the option row (under the preset row for
 * Remove) (#1158): "About {amount}" per option, with the option's words.
 * The amount runs through `usd()`; an unknown amount is the one no-data
 * glyph, never a guess. The Remove amount is the position's value at the
 * preset. The claim-and-close amount is the value alone — the mock's line
 * names fees and the deposit in the words, so today's sum with the fees in
 * is dropped.
 */
export function manageDollarLine(option: ManageOption, { feesUsd, valueUsd, preset }: ManageDollarInputs): string {
  if (option === 'claim') return `About ${feesUsd === null ? NO_DATA : usd(feesUsd)}`;
  if (option === 'remove') {
    return `About ${valueUsd === null ? NO_DATA : usd((valueUsd * preset) / 100)} from this position. Unclaimed fees stay until you claim them.`;
  }
  return `About ${valueUsd === null ? NO_DATA : usd(valueUsd)} from this position, plus fees and the deposit.`;
}

/**
 * The swipe's what-it-will-do label (#1158): "Swipe to claim", "Swipe to
 * remove {preset}%" (Max is 100) or "Swipe to claim and close".
 */
export function manageSwipeLabel(option: ManageOption, preset: number): string {
  if (option === 'claim') return 'Swipe to claim';
  if (option === 'remove') return `Swipe to remove ${preset}%`;
  return 'Swipe to claim and close';
}
