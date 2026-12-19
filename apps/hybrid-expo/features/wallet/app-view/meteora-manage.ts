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
 * wallet mapping MeteoraPositionActionSheet.tsx uses for both signing
 * methods, and the pool is passed through as given
 * with no fabricated fields (unlike the market sheet's portfolio-pool
 * stand-in).
 *
 * `manageOutcome` maps the position-action adapter's result onto what the
 * Manage sheet does with it (#1007; presentation #1159): a confirmed action
 * reloads the lists; a cancelled approval reloads nothing; syncing, partial
 * and submitted reload, and no second swipe is possible. The sheet never
 * closes itself — the user closes it.
 *
 * `manageStrip` (#1159) is the one pure mapping from a result kind — the
 * adapter's five result states plus a thrown error — to the neutral strip
 * the sheet keeps open under: title, message, buttons and whether the swipe
 * stays as the locked "Locked until you close" placeholder.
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
import type { ManageEstimate } from '@/features/meteora/meteora.manage-estimate';
import { MANAGE_FEE_LIMIT_LAMPORTS, matchesReview } from '@/features/meteora/meteora.manage-amounts';
import { formatWalletAtomicAmount } from '@/features/meteora/meteora.wallet-balances';
import { decimalToAtomic } from '@/features/meteora/meteora.form';
import type { MeteoraAddLiquidityPreview, MeteoraClaimPreview, MeteoraRemovePreview, MeteoraPositionActionsAdapter, MeteoraPositionSummary } from '@/features/meteora/meteora.position-actions';
import { NO_DATA } from '@/lib/format';
import { meteoraContextWallet } from '@/features/meteora/meteora.wallet-send';
import { usd } from './meteora-top';
import type { useWallet } from '@/hooks/useWallet';

export function toMeteoraPositionSummary(position: WalletMeteoraPosition): MeteoraPositionSummary {
  return {
    positionAddress: position.address,
    poolAddress: position.poolAddress,
    lowerBinId: position.lowerBinId,
    upperBinId: position.upperBinId,
    activeBinId: position.activeBinId ?? null,
    isOutOfRange: position.outOfRange,
  };
}

export function buildMeteoraPrepareContext(
  pool: MeteoraPoolDetail,
  freshness: MeteoraFreshness,
  wallet: ReturnType<typeof useWallet>,
  getWallet?: () => ReturnType<typeof useWallet>,
): MeteoraPrepareContext {
  return {
    pool,
    poolFreshness: freshness,
    walletAddress: wallet.address,
    connection: wallet.connection,
    wallet: meteoraContextWallet(wallet),
    getWalletSnapshot: () => meteoraContextWallet(getWallet?.() ?? wallet),
  };
}

/** What the Manage sheet does with an action result (#1007; #1159). */
export interface ManageSheetOutcome {
  /** Reload the wallet lists — something may have changed on chain. */
  reload: boolean;
  /** The adapter's message for the note slot; null only for confirmed. */
  message: string | null;
  /** Keep the slider disabled (syncing, partial, submitted, cancelled). */
  lock: boolean;
}

/**
 * Maps an action result onto the sheet's outcome (#1007; presentation in
 * #1159). The adapter throws for the real failures, so a returned result is
 * one of five states, and no state closes the sheet any more (#1159) — the
 * confirmed state reloads and the Done strip shows. `cancelled` means the
 * wallet refused before anything signed — the position is unchanged, so no
 * reload, and the strip's Retry re-arms the slider. `syncing`, `partial`
 * and `submitted` may have changed the position on chain — reload the
 * lists, show the adapter's message, and keep the swipe locked so it cannot
 * be swiped a second time.
 */
export function manageOutcome(result: MeteoraExecuteResult): ManageSheetOutcome {
  switch (result.state) {
    case 'confirmed':
      return { reload: true, message: null, lock: false };
    case 'cancelled':
      return { reload: false, message: result.message, lock: true };
    case 'syncing':
    case 'partial':
    case 'submitted':
      return { reload: true, message: result.message, lock: true };
  }
}

/**
 * The one neutral strip the Manage sheet keeps open after a result (#1159):
 * the bold title and dim message under the option row, the buttons under
 * the collapsed body, and whether the swipe stays on screen as the locked
 * "Locked until you close" placeholder. The buttons:
 *
 * - `'close'`: one hairline Close (confirmed).
 * - `'retry'`: gold-outline Retry beside a hairline Close (cancelled, a
 *   thrown error) — Retry clears the strip and re-arms the slider with the
 *   option and preset still chosen.
 * - `'close-and-check'`: one hairline "Close and check the position" over
 *   the locked placeholder (partial, syncing, submitted) — no Retry, so no
 *   second swipe is possible.
 */
export interface ManageStrip {
  /** The strip's bold title line. */
  title: string;
  /** The strip's dim message line, with no token amounts (#1154 spike). */
  message: string;
  /** The buttons under the collapsed body. */
  buttons: 'close' | 'retry' | 'close-and-check';
  /** The swipe stays on screen, locked ("Locked until you close"). */
  locked: boolean;
}

/** The strip's input kinds: the adapter's result states plus a thrown error. */
export type ManageStripKind = MeteoraExecuteResult['state'] | 'thrown';

/**
 * Maps one result kind (+ the option and preset for the Done message, and
 * the adapter's or the thrown error's message) onto the strip (#1159). The
 * confirmed message names the action and says the tokens are in the wallet
 * — the adapter's confirmed message is not shown, and no strip string
 * carries an amount. Every string is plain — no red: a failure is "Could
 * not finish" or "Nothing changed" in the same neutral type as "Done". The
 * cancelled words are fixed; the thrown message is the sheet's existing
 * error text; partial and the sent states carry the adapter's message
 * untouched.
 */
export function manageStrip(
  kind: ManageStripKind,
  { option, preset, message }: { option: ManageTab; preset: number; message: string },
): ManageStrip {
  switch (kind) {
    case 'confirmed': {
      if (option === 'add') return { title: 'Done', message: 'Added funds to this position.', buttons: 'close', locked: false };
      const did =
        option === 'claim'
          ? 'Claimed the fees'
          : option === 'remove'
            ? `Removed ${preset}%`
            : 'Closed the position';
      return { title: 'Done', message: `${did}. The tokens are in your wallet.`, buttons: 'close', locked: false };
    }
    case 'cancelled':
      return {
        title: 'Nothing changed',
        message: 'You cancelled in your wallet. Your money is safe.',
        buttons: 'retry',
        locked: false,
      };
    case 'thrown':
      return { title: 'Could not finish', message, buttons: 'retry', locked: false };
    case 'partial':
      return { title: 'Partly done', message, buttons: 'close-and-check', locked: true };
    case 'syncing':
      return { title: 'Confirmed · Updating position', message, buttons: 'close-and-check', locked: true };
    case 'submitted':
      return { title: 'Confirmation unknown', message, buttons: 'close-and-check', locked: true };
  }
}

/** The Manage sheet's three options, in display order (#1158). */
export type ManageTab = ManageOption | 'add';
export type ManageOption = 'claim' | 'remove' | 'close';

/** The dollar line's inputs: position fees, the position value, the preset in percent. */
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
export function manageSwipeLabel(option: ManageTab, preset: number): string {
  if (option === 'add') return 'Swipe to add funds';
  if (option === 'claim') return 'Swipe to claim';
  if (option === 'remove') return `Swipe to remove ${preset}%`;
  return 'Swipe to claim and close';
}

export const wrappedSol = 'So11111111111111111111111111111111111111112';
export const MANAGE_FEE_LIMIT_SOL = formatWalletAtomicAmount(MANAGE_FEE_LIMIT_LAMPORTS, 9);
export type ManageReview = {
  preview: MeteoraClaimPreview | MeteoraRemovePreview;
  estimate: ManageEstimate;
};

export function manageSelectionKey(wallet: string, position: WalletMeteoraPosition, option: ManageTab, preset: number) {
  return [wallet, position.poolAddress, position.address, option, option === 'remove' ? preset : 0].join(':');
}

export async function reviewManage(
  adapter: Pick<MeteoraPositionActionsAdapter, 'prepareClaim' | 'prepareRemove'>,
  context: MeteoraPrepareContext, position: WalletMeteoraPosition, option: ManageOption, preset: number,
  getBalance: (wallet: string) => Promise<string>,
): Promise<ManageReview> {
  const wallet = context.walletAddress;
  if (!wallet || wallet !== context.wallet.address || !context.wallet.connected || context.pool.address !== position.poolAddress
    || context.poolFreshness.state === 'stale') throw new Error('Refresh your wallet and pool.');
  if (option === 'remove' && ![25, 50, 75].includes(preset)) throw new Error('Choose a partial removal.');
  const summary = toMeteoraPositionSummary(position);
  const bps = option === 'claim' ? 0 : option === 'close' ? 10000 : preset * 100;
  const [preview, sol] = await Promise.all([
    option === 'claim' ? adapter.prepareClaim(context, summary)
      : adapter.prepareRemove(context, summary, bps, option === 'close'),
    getBalance(wallet),
  ]);
  const { estimate } = preview;
  if (!estimate) throw new Error('A wallet estimate is unavailable on this platform.');
  if (estimate.wallet !== wallet || estimate.positionAddress !== position.address || estimate.poolAddress !== position.poolAddress
    || estimate.removeBps !== bps || estimate.claimAndClose !== (option === 'close')
    || estimate.action !== (option === 'claim' ? 'claim' : option === 'close' ? 'close_position' : 'remove_liquidity')
    || preview.positionAddress !== position.address || preview.poolAddress !== position.poolAddress) {
    throw new Error('The selection changed. Review the position again.');
  }
  if (option === 'claim' && !Object.values(estimate.tokenDeltas).some(raw => BigInt(raw) > 0n)) {
    throw new Error('Nothing to claim yet.');
  }
  if (!/^\d+(\.\d{1,9})?$/.test(sol)) throw new Error('SOL balance unavailable.');
  const [whole, fraction = ''] = sol.split('.');
  const available = BigInt(whole + fraction.padEnd(9, '0'));
  const needed = BigInt(estimate.networkLamports) + BigInt(estimate.rentRequiredLamports) + BigInt(estimate.temporaryRentLamports);
  if (available < needed) throw new Error('Insufficient SOL for network fees and account rent.');
  return { preview, estimate };
}

type DisplayEstimate = NonNullable<MeteoraAddLiquidityPreview['estimate']>;
// Position reconciliation is in pool tokens. Exclude network charges and rent.
export function reviewedMovement(estimate: DisplayEstimate, pool: MeteoraPoolDetail) {
  const amount = (mint: string) => {
    const raw = BigInt(estimate.tokenDeltas[mint] ?? '0');
    return formatWalletAtomicAmount(String(raw < 0n ? -raw : raw), estimate.mintDecimals[mint]);
  };
  return { x: amount(pool.tokenX.address), y: amount(pool.tokenY.address) };
}

export function netWalletAmounts(estimate: DisplayEstimate) {
  const amounts = { ...estimate.tokenDeltas };
  amounts[wrappedSol] = String(BigInt(amounts[wrappedSol] ?? '0') + BigInt(estimate.rentReturnedLamports)
    - BigInt(estimate.networkLamports) - BigInt(estimate.rentRequiredLamports));
  return amounts;
}

export function formatManageAmounts(
  amounts: Record<string, string>, estimate: DisplayEstimate, symbols: Record<string, string>, signed = true,
) {
  return Object.entries(amounts).map(([mint, raw]) => {
    const decimals = mint === wrappedSol ? 9 : estimate.mintDecimals[mint];
    const amount = BigInt(raw);
    const sign = amount < 0n ? '−' : signed && amount > 0n ? '+' : '';
    const value = formatWalletAtomicAmount((amount < 0n ? -amount : amount).toString(), decimals);
    const symbol = mint === wrappedSol ? 'SOL' : symbols[mint] ?? mint.slice(0, 5) + '…' + mint.slice(-5);
    return sign + value + ' ' + symbol;
  }).join('\n') || '—';
}

/** Display-only conversion. Never mutate the signed review's raw amounts. */
export function manageNetUsd(estimate: DisplayEstimate, prices: { mint: string; usdPrice: number | null }[]) {
  return manageAmountsUsd(estimate, prices, netWalletAmounts(estimate));
}

export function manageAmountsUsd(
  estimate: DisplayEstimate, prices: { mint: string; usdPrice: number | null }[], amounts: Record<string, string>,
) {
  let net = 0;
  for (const [mint, raw] of Object.entries(amounts)) {
    if (BigInt(raw) === 0n) continue;
    const price = prices.find(row => row.mint === mint)?.usdPrice;
    if (!price || !Number.isFinite(price) || price < 0) return null;
    const decimals = mint === wrappedSol ? 9 : estimate.mintDecimals[mint];
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) return null;
    net += Number(raw) / 10 ** decimals * price;
  }
  return Number.isFinite(net) ? net : null;
}

export type AddReview = {
  preview: MeteoraAddLiquidityPreview;
  estimate: DisplayEstimate;
};

type SwipeInputs = {
  actions: MeteoraPositionActionsAdapter;
  context: MeteoraPrepareContext;
  position: WalletMeteoraPosition;
  option: ManageTab;
  preset: number;
  amountX: string;
  amountY: string;
  balances?: { x: string | null; y: string | null };
  getBalance: (wallet: string) => Promise<string>;
  displayed: ManageReview | AddReview;
  costsKnown: boolean;
  isCurrent: () => boolean;
};

function withinReview(displayed: ManageReview | AddReview, fresh: ManageReview | AddReview, costsKnown: boolean) {
  const prior = displayed.estimate;
  const next = fresh.estimate;
  const maxFee = costsKnown ? prior.networkLamports : MANAGE_FEE_LIMIT_LAMPORTS;
  if (next.displayOnly || BigInt(next.networkLamports) > BigInt(maxFee)
    || prior.rentReturnedLamports !== next.rentReturnedLamports
    || prior.rentRequiredLamports !== next.rentRequiredLamports
    || (costsKnown && prior.temporaryRentLamports !== next.temporaryRentLamports)) return false;
  const a = displayed.preview;
  const b = fresh.preview;
  if (a.poolAddress !== b.poolAddress || a.positionAddress !== b.positionAddress) return false;
  if ('tokenXAtomic' in a || 'tokenXAtomic' in b) {
    return 'tokenXAtomic' in a && 'tokenXAtomic' in b && a.walletAddress === b.walletAddress
      && a.lowerBinId === b.lowerBinId && a.upperBinId === b.upperBinId && a.strategy === b.strategy
      && a.tokenXAtomic === b.tokenXAtomic && a.tokenYAtomic === b.tokenYAtomic;
  }
  // Before the first swipe the fee is bounded, temporary account rent is
  // checked against available SOL and returned within the transaction.
  if (!('principal' in prior) || !('principal' in next)) return false;
  return matchesReview({
    ...prior, networkLamports: next.networkLamports,
    temporaryRentLamports: next.temporaryRentLamports,
    // A local estimate authorizes one transaction. A split plan needs
    // explicit review before the first wallet handoff.
    transactionCount: costsKnown ? prior.transactionCount : 1,
  }, next);
}

export async function reviewForSwipe(input: SwipeInputs) {
  const { context, position, option, preset, amountX, amountY, balances, displayed, costsKnown, isCurrent } = input;
  const check = () => {
    const wallet = context.getWalletSnapshot?.() ?? context.wallet;
    if (!isCurrent() || !wallet.connected || wallet.address !== context.walletAddress ||
        context.pool.address !== position.poolAddress || !context.pool.approvedByMeteora) {
      throw new Error('The selection changed. Review the position again.');
    }
  };
  check();
  const actions = input.actions.forSwipe?.() ?? input.actions;
  const review = option === 'add'
    ? await reviewDeposit(actions, context, position, amountX, amountY, balances)
    : await reviewManage(actions, context, position, option, preset, input.getBalance);
  check();
  const age = Date.now() - Date.parse(review.estimate.asOf);
  if (review.estimate.displayOnly || !(age >= 0 && age < 30_000)) {
    throw new Error('Position estimate changed or expired. Review the updated amounts.');
  }
  const changed = !withinReview(displayed, review, costsKnown);
  return { review, changed, actions };
}

export async function reviewDeposit(
  adapter: Pick<MeteoraPositionActionsAdapter, 'prepareAdd'>, context: MeteoraPrepareContext,
  position: WalletMeteoraPosition, x: string, y: string,
  balances?: { x: string | null; y: string | null },
): Promise<AddReview> {
  const { walletAddress, pool } = context;
  if (!walletAddress || !context.wallet.connected || context.wallet.address !== walletAddress
    || pool.address !== position.poolAddress || !pool.approvedByMeteora || context.poolFreshness.state === 'stale') {
    throw new Error('Refresh your wallet and pool.');
  }
  const atomic = (value: string, decimals: number) => {
    if (!value || /^0(?:\.0+)?$/.test(value)) return '0';
    return decimalToAtomic(value.startsWith('.') ? '0' + value : value, decimals);
  };
  const tokenXAtomic = atomic(x, pool.tokenX.decimals);
  const tokenYAtomic = atomic(y, pool.tokenY.decimals);
  if (tokenXAtomic === '0' && tokenYAtomic === '0') throw new Error('Enter an amount.');
  // Skip the SDK's simulation when the wallet already shows a shortfall.
  // The transaction quote still checks live accounts, rent and fees.
  for (const [token, amount, available] of [
    [pool.tokenX, tokenXAtomic, balances?.x],
    [pool.tokenY, tokenYAtomic, balances?.y],
  ] as const) {
    if (available != null && BigInt(amount) > BigInt(atomic(available, token.decimals))) {
      throw new Error(`Insufficient ${token.address === wrappedSol ? 'SOL' : token.symbol} balance.`);
    }
  }
  const preview = await adapter.prepareAdd(context, toMeteoraPositionSummary(position), {
    tokenXAtomic, tokenYAtomic, quoteCosts: true,
  });
  const { estimate } = preview;
  if (!estimate) throw new Error('A deposit estimate is unavailable on this platform.');
  if (preview.walletAddress !== walletAddress || preview.positionAddress !== position.address
    || preview.poolAddress !== position.poolAddress || preview.lowerBinId !== position.lowerBinId
    || preview.upperBinId !== position.upperBinId || preview.strategy !== 'spot'
    || preview.tokenXAtomic !== tokenXAtomic || preview.tokenYAtomic !== tokenYAtomic
    || estimate.mintDecimals[pool.tokenX.address] !== pool.tokenX.decimals
    || estimate.mintDecimals[pool.tokenY.address] !== pool.tokenY.decimals
    || estimate.tokenDeltas[pool.tokenX.address] !== String(-BigInt(tokenXAtomic))
    || estimate.tokenDeltas[pool.tokenY.address] !== String(-BigInt(tokenYAtomic))) {
    throw new Error('The deposit changed. Review this position again.');
  }
  return { preview, estimate };
}
