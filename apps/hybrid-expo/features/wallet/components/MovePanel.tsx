import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AmountInput } from '@/components/ui/AmountInput';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import RollingNumber from '@/components/ui/RollingNumber';
import StretchSlider from '@/components/ui/StretchSlider';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import {
  heldTokensFromBalances,
  SOL,
  SOL_FEE_RESERVE_LAMPORTS,
  USDC,
} from '@/features/swap/useSwapController';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { formatTook } from '@/features/swap/swap.display';
import { formatUsd, formatTokenNumber } from '@/features/swap/swap.format';
import { formatAtomicAmount, parseUiAmountToAtomic, sanitizeAmountInput } from '@/features/swap/swap.math';
import { swapTheme as color } from '@/features/swap/swap.theme';
import type { SwapToken } from '@/features/swap/swap.types';
import { useWallet } from '@/hooks/useWallet';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { PACIFICA_MARK_SVG, PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG } from '@/features/home/marketBrandAssets';
import { WalletNotConnectedPanel } from './WalletNotConnectedPanel';
import { InlinePicker } from './WalletTokenPicker';
import { truncateAddress } from './ChainRow';
import { useCopyAddress } from './useCopyAddress';
import { walletBalanceClient } from '../wallet.balance-client';
import {
  moneyLocation,
  needsNewPhoenixHold,
  moveDestinations,
  moveSourcesFrom,
  planMove,
  type MoveAppKey,
  type MoveOption,
  type MovePlan,
  type MovePlace,
  type MoveSourceOption,
} from '../move/move-plan';
import { moveRunErrorLine, moveSignerGap, NOTHING_TO_CHECK } from '../move/move-run-store';
import { usePhoenixWithdrawal } from '../move/usePhoenixWithdrawal';
import { phoenixLimit } from '../phoenix-cash';
import { useMoveRun } from '../move/useMoveRun';
import { useMoveQuote2 } from '../move/useMoveQuote2';
import { moveTokenRows, walletSolBalanceUi } from '../move/move-token-rows';
import { moveNotPossibleLine } from '../move/move-errors';
import type { MoveQuote, MoveQuoteTokens } from '../move/move-quote';
import { applyMovePrefill, movePrefillVerb, resolveWalletTokenPrefill, type MovePrefill } from '../move-prefill';
import { useWalletSummary } from '../useWalletSummary';
import type { WalletHoldings } from '@myboon/shared/wallet-summary';
import { State, useWalletRead } from './WalletRead';
import { amountAtPercent, amountIsSpendable, claimMoveIntent, percentOfAvailable, spendableAtomic, uiAmountToAtomicFloor } from '../move/move-amount';

// The three apps' brand marks, the same SVGs the Portfolio cards draw (#842).
const APP_MARK_SVG: Record<MoveAppKey, string> = {
  polymarket: POLYMARKET_MARK_SVG,
  phoenix: PHOENIX_MARK_SVG,
  pacifica: PACIFICA_MARK_SVG,
};


/** One side's pick: the place, and whether it is still a prefill. */
interface SidePick {
  place: MovePlace;
  prefilled: boolean;
}

function currency(place: MovePlace) {
  return place.kind === 'token' ? place.token.symbol : place.app === 'polymarket' ? 'pUSD' : 'USDC';
}

const idOf = (place: MovePlace): string => (place.kind === 'app' ? place.app : place.token.address);
const samePlace = (left: MovePlace, right: MovePlace): boolean => {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'app' && right.kind === 'app') return left.app === right.app;
  if (left.kind === 'token' && right.kind === 'token') {
    return left.token.address === right.token.address && left.token.decimals === right.token.decimals &&
      left.token.balanceAtomic === right.token.balanceAtomic;
  }
  return false;
};

/** A held token's balance in UI units, read exactly; null when unknown. */
function holdingUi(token: SwapToken | null | undefined): number | null {
  if (token === null || token === undefined || token.balanceAtomic === undefined || !/^\d+$/.test(token.balanceAtomic)) {
    return null;
  }
  return Number(BigInt(token.balanceAtomic)) / 10 ** token.decimals;
}

/** One Move list row: mark, name, small line, gold outline when selected,
 * dimmed and not tappable when off, the gold lock on a prefilled pick. */
function MoveRow(props: {
  side: 'from' | 'to';
  app: MoveAppKey | null;
  token: SwapToken | null;
  name: string;
  small: string;
  selected: boolean;
  dim: boolean;
  locked: boolean;
  runLocked?: boolean;
  onSelect: (() => void) | undefined;
}) {
  const { side, app, token, name, small, selected, dim, locked, runLocked, onSelect } = props;
  return (
    <Pressable
      disabled={dim || runLocked === true}
      onPress={onSelect}
      style={[styles.row, selected && styles.rowSelected, dim && styles.rowDim]}
      accessibilityRole="button"
      accessibilityLabel={`${side === 'from' ? 'Move from' : 'Move to'} ${name}`}
      accessibilityValue={side === 'from' ? { text: small } : undefined}
      accessibilityState={{ selected, disabled: dim || runLocked === true }}
    >
      {app !== null ? (
        <View style={styles.appMark}>
          <SvgXml xml={APP_MARK_SVG[app]} width={14} height={14} />
        </View>
      ) : token !== null ? (
        <SwapTokenAvatar token={token} size={24} />
      ) : null}
      <View style={styles.rowText}>
        <Text style={styles.rowName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.rowSmall} numberOfLines={1}>
          {small}
        </Text>
      </View>
      {locked ? <MaterialIcons name="lock" size={12} color={color.gold} /> : null}
    </Pressable>
  );
}

/** The group label over a column's rows (mock .mv-grp: 10px mono uppercase
 * dim with a hairline after). */
function MoveGroup({ label }: { label: string }) {
  return (
    <View style={styles.group}>
      <Text style={styles.groupText}>{label}</Text>
      <View style={styles.groupRule} />
    </View>
  );
}

/** The off slider: the grey ⊘ tile with the reason pair (mock .swipe.off:
 * the same 54-tall track dimmed, thumb on the card colour, dim slash). */
function MoveSliderOff({ small, strong, copyAddress }: { small: string; strong: string; copyAddress?: string }) {
  const { copiedKey, handleCopy } = useCopyAddress();
  const copied = copiedKey === 'move-fee';
  return (
    <View
      accessible={copyAddress === undefined}
      accessibilityLabel={small || strong}
      accessibilityState={{ disabled: true }}
      style={styles.offSlider}
    >
      <View style={styles.offThumb}>
        <MaterialIcons name="block" size={22} color={color.dim} />
      </View>
      <View style={styles.offCopy}>
        {copyAddress !== undefined ? (
          // No SOL for fees: the user's next step is to send SOL here, so the
          // small line is the wallet's address with a copy button.
          <Pressable
            onPress={() => void handleCopy('move-fee', copyAddress)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Copy your Solana wallet address"
            style={styles.offAddress}
          >
            <Text numberOfLines={1} style={styles.offSmall}>
              {truncateAddress(copyAddress)}
            </Text>
            <MaterialIcons name={copied ? 'check' : 'content-copy'} size={11} color={copied ? color.gold : color.dim} />
          </Pressable>
        ) : small !== '' ? (
          <Text numberOfLines={1} style={styles.offSmall}>
            {small}
          </Text>
        ) : null}
        {strong !== '' ? (
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={styles.offStrong}>
            {strong}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** The time on the quoted small line: "~<minutes> min" (rounded) at 120 s or
 * more, else "~<seconds> sec". */
function quoteTime(seconds: number): string {
  return seconds >= 120 ? `~${Math.round(seconds / 60)} min` : `~${seconds} sec`;
}

/** The one move reset, the same as Swap's done state: "after 3 s". */
const MOVE_DONE_RESET_MS = 3000;

/** The run slider (mock group 3 "In progress", "Done (receipt)", "Failed";
 * "Checking" — the pending tile with its own tap): the same 54-tall track, 46
 * thumb and copy shapes as Swap's status slider. The spinner tile is the
 * step in flight, the check tile says what was received, and the retry tile
 * carries the failed (or stopped) step; a tappable row is the checking tap
 * or the retry. */
function MoveRunSlider({ kind, small, strong, onPress }: {
  kind: 'pending' | 'done' | 'failed';
  small: string;
  strong: string;
  onPress?: () => void;
}) {
  const thumb = kind === 'pending' ? (
    <View style={[styles.runThumb, styles.runThumbBusy]}>
      <ActivityIndicator size="small" color={color.gold} />
    </View>
  ) : kind === 'done' ? (
    <View style={[styles.runThumb, styles.runThumbDone]}>
      <MaterialIcons name="check" size={21} color={color.navy} />
    </View>
  ) : (
    <View style={[styles.runThumb, styles.runThumbFailed]}>
      <MaterialIcons name="refresh" size={20} color={color.error} />
    </View>
  );
  const copy = (
    <View style={styles.runCopy}>
      <Text numberOfLines={2} style={styles.runSmall}>{small}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.runStrong, kind === 'failed' && styles.runStrongError]}>
        {strong}
      </Text>
    </View>
  );
  return (
    <Pressable
      disabled={onPress == null}
      onPress={onPress}
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${small} ${strong}`}
      accessibilityHint={kind === 'failed' ? 'Tries the step again' : kind === 'pending' && onPress != null ? 'Runs the step\'s status check' : undefined}
      accessibilityState={kind === 'pending' ? { busy: true, disabled: onPress == null } : { disabled: onPress == null }}
      style={[styles.runSlider, kind === 'failed' && styles.runSliderFailed, kind === 'done' && styles.runSliderDone]}
    >
      {copy}
      {thumb}
    </Pressable>
  );
}

/** The Dismiss text button (#1060): at the right end of the line it sits on
 * (absolutely positioned inside the run's money block), the same font and
 * colour as that line, underlined — the mock does not draw it. */
function MoveRunDismiss({ onDismiss }: { onDismiss: () => void }) {
  return (
    <Pressable
      hitSlop={6}
      onPress={onDismiss}
      accessibilityRole="button"
      accessibilityLabel="Dismiss this move"
      style={styles.runDismiss}
    >
      <Text style={styles.runDismissText}>Dismiss</Text>
    </Pressable>
  );
}

export function MovePanel({
  solanaAddress,
  evmAddress,
  onConnect,
  onBusyChange,
  prefill,
  phoenixWithdrawable,
  profileEntry,
  holdings,
  holdingsLoading = false,
  holdingsError,
  holdingsRetry,
  sliderRowRef,
  onSliderRowLayout,
  amountFieldRef,
  onStartMove,
}: {
  /** The Solana address Move works on; with a disconnected wallet the whole panel is the not-connected one. */
  solanaAddress: string | null;
  /** The summary call's `evm` — the Polymarket deposit wallet, for the summary call. */
  evmAddress: string | null;
  /** The not-connected panel's Connect button. */
  onConnect?: () => void;
  /** #1063: reports true while a move is running, confirming or checking, false otherwise — HomeWalletOverview locks the mode switch on it, the same seam Swap's `onBusyChange` takes. */
  onBusyChange?: (busy: boolean) => void;
  /** A side named before Move opened (Deposit fills To, Withdraw fills From). */
  prefill?: MovePrefill;
  /** Profile's verified cross USDC limit, including a zero when withdrawals are blocked. */
  phoenixWithdrawable?: number;
  profileEntry?: { valid: () => boolean; recover: () => void };
  /** Home's shared holdings read for exact wallet-token identity resolution. */
  holdings?: WalletHoldings | null;
  holdingsLoading?: boolean;
  holdingsError?: string | null;
  holdingsRetry?: () => void;
  /** #805's keyboard-lift refs, the same ones Swap's composer takes. */
  sliderRowRef?: RefObject<View | null>;
  onSliderRowLayout?: () => void;
  amountFieldRef?: RefObject<TextInput | null>;
  /** #1050's move start: called with the confirmed plan and its quote. */
  onStartMove?: (plan: MovePlan, quote: MoveQuote) => void;
}) {
  const wallet = useWallet();
  const poly = usePolymarketWallet();
  const summary = useWalletSummary(solanaAddress, evmAddress);
  const identityRead = useWalletRead<WalletHoldings>(
    solanaAddress ?? '',
    holdings === undefined && prefill?.fromWalletToken && solanaAddress
      ? `/wallet/holdings?solana=${encodeURIComponent(solanaAddress)}`
      : null,
  );
  const walletTokenRead = holdings === undefined
    ? identityRead
    : { data: holdings ?? undefined, loading: holdingsLoading, error: holdingsError ?? undefined, retry: holdingsRetry ?? identityRead.retry };
  // Held tokens: the same balances load Swap uses (`spotClient.getWalletBalances`
  // → `heldTokensFromBalances`, its SOL logo fallback inside); null while it runs.
  const [heldTokens, setHeldTokens] = useState<SwapToken[] | null>(null);
  // The typed amount, exactly as typed (Swap's Pay-field rule).
  const [amount, setAmount] = useState('');
  const [amountEditing, setAmountEditing] = useState(false);
  // The From/To picks; null means "the side default", derived below, so a
  // default also repairs itself when the summary or the balances land.
  const [picks, setPicks] = useState<{ from: SidePick | null; to: SidePick | null }>(() => {
    const pre = applyMovePrefill(prefill);
    return { from: pre.from, to: pre.to };
  });

  // The live move (#1050): the run lives in the module-level store, so leaving
  // this tab or the Wallet never stops it. While a run is on, the lists and
  // chips lock, the amount field shows the run's amount, and the slider shows
  // its step instead of the quote.
  const mover = useMoveRun({ solanaAddress, wallet, poly, newMoveOnly: profileEntry?.valid });
  const run = mover.run;
  const moveHeld = run !== null;
  const [query, setQuery] = useState('');
  const [picker,setPicker] = useState<'from'|'to'|null>(null);
  useEffect(() => { if(run) setPicker(null); },[run]);
  const closePicker = useCallback(() => {
    Keyboard.dismiss();
    setPicker(null);
  }, []);

  // A tap-requote bumps this, giving the held plan a fresh identity so the
  // quote hook's effect re-runs without changing its content.
  const [reQuote, setReQuote] = useState(0);

  // Balances load (the swap controller's loadBalances shape): one request per
  // address/session; a failure leaves the last list, Swap's never-blank rule.
  useEffect(() => {
    if (!wallet.connected || !solanaAddress) {
      setHeldTokens(null);
      return;
    }
    let cancelled = false;
    setHeldTokens(null);
    walletBalanceClient
      .getWalletBalances(solanaAddress)
      .then((result) => {
        if (!cancelled) {
          setHeldTokens(heldTokensFromBalances(result.data.tokens, (url) => url ?? undefined));
        }
      })
      .catch(() => {
        if (!cancelled) setHeldTokens([]);
      });
    return () => {
      cancelled = true;
    };
  }, [wallet.connected, wallet.sessionKey, solanaAddress, mover.refreshTick]);

  // The two lists (#1044), through Move's own token rule (#1063): From lists
  // SOL, USDC, and held tokens worth $0.01 or more, biggest USD value first;
  // To lists the three apps plus SOL and USDC only — a move ends in an app, SOL
  // or USDC. The full `heldTokens` stays for the balances, the quotes and the
  // picks (Swap's held-token list keeps its behaviour). While the balances
  // load the lists stay app-only, as shipped.
  const walletTokens = useMemo(() => (heldTokens === null ? [] : moveTokenRows(heldTokens)), [heldTokens]);
  const owner = wallet.connected && wallet.sessionKey && wallet.address === solanaAddress ? solanaAddress : null;
  const currentSummary = owner && !summary.loading && !summary.error && summary.summary?.solana === owner
    ? summary.summary : null;
  const sources = useMemo(() => {
    const options = moveSourcesFrom(summary.summary, walletTokens);
    if (phoenixWithdrawable === undefined && currentSummary) return options;
    const limit = owner ? phoenixLimit(phoenixWithdrawable) : null;
    return options.map((option) => option.id === 'phoenix'
      ? { ...option, balanceUsd: limit, disabled: !limit }
      : option);
  }, [summary.summary, walletTokens, phoenixWithdrawable, currentSummary, owner]);
  const destinations = useMemo(() => moveDestinations(walletTokens), [walletTokens]);
  // Solana USDC as a place, held or not (the default To and a prefill's other
  // side land on it; the token rule (#1063) lists USDC either way).
  const usdcPlace = useMemo<MovePlace>(() => {
    const held = heldTokens?.find((token) => token.address === USDC.address);
    return { kind: 'token', token: held ?? USDC };
  }, [heldTokens]);

  // Default From: the From option with the highest USD balance (first on a tie).
  const defaultFrom = useMemo<MoveSourceOption | null>(() => {
    let best: MoveSourceOption | null = null;
    let bestValue = -1;
    for (const option of sources) {
      const value = option.balanceUsd ?? 0;
      if (value > bestValue) {
        best = option;
        bestValue = value;
      }
    }
    return best;
  }, [sources]);

  // Effective picks. An untouched side falls back to its default, recomputed
  // whenever the lists change; a picked side (never null again) never moves.
  // A side that carries a prefill pins the OTHER side's default to Solana
  // USDC (the issue's prefill rule), ahead of the usual highest-USD pick.
  const resolvedWalletToken = useMemo(() => {
    const target = prefill?.fromWalletToken;
    return target ? resolveWalletTokenPrefill(target, walletTokenRead.data, heldTokens ?? []) : null;
  }, [prefill?.fromWalletToken, walletTokenRead.data, heldTokens]);
  const walletTokenPrefillLoading = Boolean(prefill?.fromWalletToken) && (heldTokens === null || walletTokenRead.loading);
  const walletTokenPrefillUnavailable = Boolean(prefill?.fromWalletToken) && !walletTokenPrefillLoading &&
    (Boolean(walletTokenRead.error) || resolvedWalletToken === null || !walletTokens.some((token) =>
      samePlace({ kind: 'token', token }, { kind: 'token', token: resolvedWalletToken }),
    ));
  const fromPick = useMemo<SidePick>(
    () =>
      run ? {place:run.from,prefilled:false} :
      prefill?.fromWalletToken && resolvedWalletToken && picks.from === null ? {place:{kind:'token',token:resolvedWalletToken},prefilled:true} :
      picks.from ??
      {
        place: (picks.to?.prefilled ? usdcPlace : defaultFrom === null ? usdcPlace : (defaultFrom.place as MovePlace)),
        prefilled: false,
      },
    [run,picks.from, picks.to, defaultFrom, usdcPlace,prefill?.fromWalletToken,resolvedWalletToken],
  );
  const toPick = useMemo<SidePick>(() => {
    if(run) return {place:run.to,prefilled:false};
    if (picks.to) return picks.to;
    if (picks.from?.prefilled) return { place: usdcPlace, prefilled: false };
    // To = Solana USDC, or Phoenix when From is Solana USDC (the issue's
    // default pair; a prefilled From with an untouched To lands here).
    const fromIsUsdc = fromPick.place.kind === 'token' && fromPick.place.token.address === USDC.address;
    return { place: fromIsUsdc ? { kind: 'app', app: 'phoenix' } : usdcPlace, prefilled: false };
  }, [run,picks.to, picks.from, fromPick, usdcPlace]);

  const missing = !run && walletTokenPrefillUnavailable && picks.from === null;
  const dataLoading = heldTokens === null || (summary.summary === null && summary.loading) || walletTokenPrefillLoading;
  // Nothing to move: every From balance is 0 (an app's cash, or a listed
  // token's balance — #1063 lists only priced tokens, SOL and USDC).
  const nothingToMove = useMemo(
    () =>
      sources.every((option) => {
        if (option.place.kind === 'app') return (option.balanceUsd ?? 0) === 0;
        return (holdingUi(option.place.token) ?? 0) === 0;
      }),
    [sources],
  );

  const fromOption = useMemo<MoveSourceOption | null>(
    () => sources.find((option) => {
      if (prefill?.fromWalletToken && resolvedWalletToken && picks.from === null) {
        return option.place.kind === 'token' && samePlace(option.place, fromPick.place);
      }
      return samePlace(option.place as MovePlace, fromPick.place);
    }) ?? null,
    [sources, fromPick, prefill?.fromWalletToken, resolvedWalletToken, picks.from],
  );
  const fromHolding = useMemo<SwapToken | null>(() => {
    const place = fromPick.place;
    if (place.kind !== 'token') return null;
    if (prefill?.fromWalletToken && resolvedWalletToken && picks.from === null) return resolvedWalletToken;
    return heldTokens?.find((token) => token.address === place.token.address) ?? null;
  }, [fromPick, heldTokens, prefill?.fromWalletToken, resolvedWalletToken, picks.from]);
  // The amount's unit (USDC for apps) and the From balance in that unit.
  const fromSymbol = missing ? '' : currency(fromPick.place);
  const fromToken = fromPick.place.kind === 'app' ? USDC : fromPick.place.token;
  const phoenixSource = fromPick.place.kind === 'app' && fromPick.place.app === 'phoenix';
  const verifyPhoenix = phoenixSource && !moveHeld && phoenixWithdrawable === undefined;
  const displayed = fromOption?.balanceUsd ?? null;
  const check = usePhoenixWithdrawal(
    verifyPhoenix ? owner : null, wallet.sessionKey, currentSummary, displayed,
  );
  const fromBalanceUi = fromPick.place.kind === 'token' ? holdingUi(fromHolding)
    : verifyPhoenix && displayed ? check?.cap ?? null : displayed;
  const maxSpendableAtomic = useMemo(() => {
    if (fromPick.place.kind === 'app') {
      return fromBalanceUi === null || (!phoenixSource && fromBalanceUi <= 0)
        ? null : uiAmountToAtomicFloor(fromBalanceUi, USDC.decimals);
    }
    const balance = fromHolding?.balanceAtomic ?? null;
    if (balance === null) return null;
    return spendableAtomic(balance, fromHolding?.address === SOL.address ? SOL_FEE_RESERVE_LAMPORTS.toString() : '0');
  }, [fromPick, fromBalanceUi, phoenixSource, fromHolding]);
  const typedAtomic = useMemo(() => {
    if (!amount.trim()) return null;
    try {
      const parsed = parseUiAmountToAtomic(amount, fromToken.decimals);
      return /^\d+$/.test(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }, [amount, fromToken.decimals]);
  // The run stores a number. Do not let conversion change the amount the user held.
  const exactAmount = !phoenixSource || uiAmountToAtomicFloor(Number(amount), USDC.decimals) === typedAtomic;
  const projectedAtomic = maxSpendableAtomic !== null && typedAtomic !== null &&
    BigInt(typedAtomic) > 0n && BigInt(typedAtomic) <= BigInt(maxSpendableAtomic)
    ? (() => {
        const fullBalance = fromPick.place.kind === 'token' ? fromHolding?.balanceAtomic : maxSpendableAtomic;
        return fullBalance && /^\d+$/.test(fullBalance) && BigInt(fullBalance) >= BigInt(typedAtomic)
          ? (BigInt(fullBalance) - BigInt(typedAtomic)).toString()
          : null;
      })()
    : null;
  const availableText = maxSpendableAtomic === null
    ? 'Available —'
    : `Available ${formatAtomicAmount(maxSpendableAtomic, fromToken.decimals)} ${fromSymbol}`;
  const projectedText = projectedAtomic === null
    ? undefined
    : `Projected ${formatAtomicAmount(projectedAtomic, fromToken.decimals)} ${fromSymbol} remaining`;

  // The amount's USD value: the token price applied; unknown when there is no
  // price or no balance to divide it out of (USDC and the apps' cash are $1).
  const amountUsd = useMemo<number | null>(() => {
    const amountValue = Number(amount.trim());
    if (!Number.isFinite(amountValue) || amountValue <= 0) return null;
    if (fromPick.place.kind === 'app') return amountValue;
    if (fromPick.place.token.address === USDC.address) return amountValue;
    if (fromHolding === null || fromHolding.usdValue == null) return null;
    const balance = holdingUi(fromHolding);
    if (balance === null || balance <= 0) return null;
    return amountValue * (fromHolding.usdValue / balance);
  }, [amount, fromPick, fromHolding]);

  // The wallet's SOL, as typed; the planner's fee check reads it. Null only
  // while the balances load: a wallet with no SOL entry holds 0, and the check
  // must refuse then, not skip (a move needing a Solana fee would start and
  // fail halfway).
  const solBalanceUi = useMemo<number | null>(() => walletSolBalanceUi(heldTokens), [heldTokens]);

  const plan = useMemo<MovePlan>(() => {
    if (dataLoading) return { ok: false, reason: { line: 'Enter an amount', strong: '' } };
    if (missing) return {ok:false,reason:{line:'This token is unavailable',strong:'Choose another source'}};
    if (nothingToMove) {
      return { ok: false, reason: { line: 'Not possible · Nothing to move yet', strong: 'Add funds with Receive' } };
    }
    return planMove({
      from: fromPick.place,
      to: toPick.place,
      amountUi: amount,
      amountUsd,
      fromBalanceUi,
      solBalanceUi,
    });
  }, [missing,dataLoading, nothingToMove, fromPick, toPick, amount, amountUsd, fromBalanceUi, solBalanceUi]);

  // The quote hook keys its effect on the plan's identity; the tap-requote
  // copies the plan (same content, new identity) to ask for a fresh quote.
  const quotePlan = useMemo<MovePlan>(
    () =>
      reQuote === 0
        ? plan
        : plan.ok
          ? { ok: true, steps: plan.steps }
          : { ok: false, reason: plan.reason },
    [plan, reQuote],
  );

  // Quote deps (`quoteMove` reads them at quote time; their identity is
  // free): mint/decimals for the held tokens and the two picks (an "Other
  // token…" pick can be unheld), plus the move's recipients (the Solana
  // wallet, and the Polymarket deposit address `tradingAddress ?? polygonAddress`).
  const quoteTokens = useMemo<MoveQuoteTokens>(() => {
    const tokens: MoveQuoteTokens = {};
    const addToken = (token: SwapToken) => {
      if (token.symbol !== SOL.symbol && token.symbol !== USDC.symbol) {
        tokens[token.symbol] = { mint: token.address, decimals: token.decimals };
      }
    };
    (heldTokens ?? []).forEach(addToken);
    for (const pick of [fromPick, toPick]) {
      if (pick.place.kind === 'token') addToken(pick.place.token);
    }
    return tokens;
  }, [heldTokens, fromPick, toPick]);
  const walletTokenIdentity = (place: MovePlace) => {
    if (place.kind !== 'token') return null;
    return walletTokenRead.data?.items.filter((item) => item.mint === place.token.address &&
      item.quantityRaw === place.token.balanceAtomic && item.decimals === place.token.decimals)
      .map((item) => `${item.assetKey}:${item.kind}`).sort() ?? [];
  };
  const draftKey = JSON.stringify([
    wallet.sessionKey,
    solanaAddress,
    poly.tradingAddress ?? poly.polygonAddress,
    idOf(fromPick.place), fromPick.place.kind === 'token' ? fromPick.place.token.balanceAtomic : null,
    fromPick.place.kind === 'token' ? fromPick.place.token.decimals : null,
    walletTokenIdentity(fromPick.place),
    prefill?.fromWalletToken && picks.from === null ? prefill.fromWalletToken.assetKey : null,
    idOf(toPick.place), toPick.place.kind === 'token' ? toPick.place.token.balanceAtomic : null,
    toPick.place.kind === 'token' ? toPick.place.token.decimals : null,
    amount,
    fromBalanceUi,
    maxSpendableAtomic,
    check?.expires,
    quotePlan.ok ? quotePlan.steps : quotePlan.reason,
  ]);
  const move = useMoveQuote2(quotePlan, amount, {
    tokens: quoteTokens,
    recipients: {
      solana: solanaAddress ?? undefined,
      polymarket: poly.tradingAddress ?? poly.polygonAddress ?? undefined,
    },
  }, draftKey);

  // A refresh failure keeps the last quote; its numbers stay on the slider
  // with the retry line until a tap asks for a fresh quote.
  const refreshFailed = move.quote !== null && move.error !== null && !move.refreshing;
  const quote = move.quote;
  const moveIntentKey = JSON.stringify([
    draftKey,
    quotePlan.ok ? quotePlan.steps : quotePlan.reason,
    quote ? [quote.receiveUi, quote.receiveSymbol, quote.fees, quote.timeSeconds] : null,
  ]);
  const latestMoveIntent = useRef(moveIntentKey);
  latestMoveIntent.current = moveIntentKey;
  const completedMoveIntent = useRef<string | null>(null);
  useEffect(() => {
    completedMoveIntent.current = null;
  }, [moveIntentKey]);
  const previousRun = useRef(run);
  useEffect(() => {
    if (previousRun.current !== null && run === null) completedMoveIntent.current = null;
    previousRun.current = run;
  }, [run]);

  // The Done phase resets to ready after 3 s, same as Swap; the timer lives
  // here, so returning to a done panel past its deadline dismisses at once.
  useEffect(() => {
    if (mover.phase !== 'done') return;
    const elapsed = mover.doneAt != null ? Date.now() - mover.doneAt : 0;
    const timer = setTimeout(mover.dismiss, Math.max(0, MOVE_DONE_RESET_MS - elapsed));
    return () => clearTimeout(timer);
  }, [mover.phase, mover.doneAt, mover.dismiss]);

  // The done → ready handover clears the typed amount (the reset rule).
  const previousPhase = useRef(mover.phase);
  useEffect(() => {
    if (previousPhase.current === 'done' && mover.phase === 'ready') setAmount('');
    previousPhase.current = mover.phase;
  }, [mover.phase]);

  // #1063: the mode switch locks while a move is pending (mock: "Locked while
  // a move is pending.") — busy is true while the run is running, confirming
  // or checking (an unknown step awaiting or running its check), and false
  // otherwise (ready, done, failed-with-retry). HomeWalletOverview passes
  // `setTradeBusy`, the same seam Swap's onBusyChange takes.
  const moveBusy =
    run !== null && (mover.phase === 'running' || mover.phase === 'confirming' || run.unknownAt != null);
  useEffect(() => {
    // A previous receipt belongs to Wallet. The recovery prompt has no
    // controls to drive it and must let the user leave.
    onBusyChange?.(moveBusy && (!profileEntry || mover.profileGate === 'ready'));
  }, [moveBusy, onBusyChange, profileEntry, mover.profileGate]);

  // Every settled step refreshes the wallet summary; the balances effect
  // below re-runs on the same tick.
  const summaryRetry = summary.retry;
  useEffect(() => {
    if (mover.refreshTick > 0) summaryRetry();
  }, [mover.refreshTick, summaryRetry]);

  const pickRow = useCallback((side: 'from' | 'to', place: MovePlace, id: string) => {
    setPicks((current) => {
      const selected = current[side];
      // Re-picking the selected row changes nothing (a prefilled row keeps
      // its tag until ANOTHER row on that side gets picked).
      if (selected && samePlace(selected.place, place)) return current;
      return { ...current, [side]: { place, prefilled: false } };
    });
    if (side === 'from') {
      // The typed amount is in the From unit; match the new unit's decimals
      // (Swap re-sanitizes the typed amount on a token change the same way).
      const decimals = place.kind === 'app' ? USDC.decimals : place.token.decimals;
      setAmount((typed) => sanitizeAmountInput(typed, decimals));
    }
  }, []);
  const onAmount = useCallback(
    (typed: string) => setAmount(sanitizeAmountInput(typed, fromToken.decimals)),
    [fromToken.decimals],
  );

  const fillPercent = useCallback((percent: number) => {
    const atomic = amountAtPercent(maxSpendableAtomic, percent);
    if (atomic === null) return;
    setAmount(sanitizeAmountInput(formatAtomicAmount(atomic, fromToken.decimals, fromToken.decimals), fromToken.decimals));
  }, [maxSpendableAtomic, fromToken.decimals]);

  const reQuoteTap = useCallback(() => setReQuote((value) => value + 1), []);

  const verb = movePrefillVerb(picks);
  // The slider's lines. Quoted: "<n> step(s) · $<total> fees · ~<time>" over
  // "Swipe to <verb> <amount> <unit> → ≈<receive> <receiveSymbol>". A refresh
  // in flight dims the same numbers (`refreshing` → disabled); a refresh
  // failure swaps the small line for the retry line and keeps the strong one.
  // No quote and no failure (first load): the steps over the plain verb.
  const stepsLabel = quotePlan.ok ? `${quotePlan.steps.length} step${quotePlan.steps.length === 1 ? '' : 's'}` : '';

  // The run's own numbers: where the money sits, the receipt's sent and got.
  const money = moveHeld && run ? moneyLocation(run) : null;
  const sentUnit = run ? currency(run.from) : fromSymbol;

  // The signer gap (#1061): every plan step's signer present, else this
  // wallet cannot run the move — the slider stays off and says so before the
  // swipe (a mid-run guard would leave the user holding unasked-for USDC).
  const signerGap = moveSignerGap(quotePlan, {
    signTransaction: typeof wallet.signTransaction === 'function',
    signAndSendTransaction: typeof wallet.signAndSendTransaction === 'function',
    signMessage: typeof wallet.signMessage === 'function',
    polymarketClient: poly.client != null,
  });
  // Hold completion revalidates the full visible intent against this render.
  // The control binds the hold to intentKey; this second guard covers a
  // quote/identity change between its timer and this controller callback.
  const onMoveConfirm = useCallback(() => {
    if (profileEntry && (!profileEntry.valid() || mover.profileGate !== 'ready')) return;
    if (!claimMoveIntent(moveIntentKey, latestMoveIntent.current, completedMoveIntent.current)) return;
    if (!wallet.connected || run || move.refreshing || move.error || !quotePlan.ok || quote === null || signerGap !== null || missing || dataLoading) return;
    if (verifyPhoenix && !check?.valid()) return;
    if (!exactAmount || !amountIsSpendable(typedAtomic, maxSpendableAtomic)) return;
    completedMoveIntent.current = moveIntentKey;
    onStartMove?.(quotePlan, quote);
    mover.start(quotePlan, quote, fromPick.place, toPick.place, Number(amount.trim()));
  }, [profileEntry, verifyPhoenix, check, moveIntentKey, run, move.refreshing, move.error, quotePlan, quote, signerGap, missing, dataLoading,
    exactAmount, typedAtomic, maxSpendableAtomic, onStartMove, mover, fromPick.place, toPick.place, amount, wallet.connected]);

  if (profileEntry && mover.profileGate !== 'ready') {
    if (mover.profileGate === 'checking') return <ActivityIndicator accessibilityLabel="Checking previous moves" />;
    return (
      <View style={{ padding: 16, gap: 12 }}>
        <Text style={styles.rowSmall}>A new move is unavailable. Open Move in Wallet to review previous activity.</Text>
        <Pressable accessibilityRole="button" onPress={profileEntry.recover} style={{ minHeight: 44 }}>
          <Text style={styles.runReceiptValue}>Open Wallet</Text>
        </Pressable>
      </View>
    );
  }

  // The slider body: a run shows its own slider (mock group 3: In progress,
  // Done (receipt), Failed, Checking); the ready panel shows the quote slider
  // or — for every off state: a planner rejection, a first quote attempt that
  // came back unavailable, or a step this wallet cannot sign (the signer gap,
  // #1061) — the grey ⊘ tile.
  let sliderBody: ReactNode;
  if (run === null && mover.error) {
    sliderBody = <MoveRunSlider kind="failed" small={mover.error} strong="Tap to check again" onPress={mover.restore} />;
  } else if (run !== null) {
    const total = Math.max(1, run.steps.length);
    if (mover.phase === 'done') {
      const fees = mover.feesUsd != null ? formatUsd(mover.feesUsd) : null;
      const loc = money ?? { where: '', amountUi: 0, symbol: '' };
      sliderBody = (
        <MoveRunSlider
          kind="done"
          small={`Done${fees ? ` · ${fees} fees` : ''} · took ${formatTook(mover.ranMs)}`}
          strong={`+${formatTokenNumber(loc.amountUi)} ${loc.symbol} in ${loc.where}`}
        />
      );
    } else if (run.needsOutputReview) {
      sliderBody = (
        <MoveRunSlider
          kind="done"
          small={`Step ${run.completed} of ${total} confirmed, move paused`}
          strong="Review your wallet balance"
        />
      );
    } else if (run.unknownAt != null) {
      sliderBody = (
        <MoveRunSlider
          kind="pending"
          small={`Step ${run.unknownAt + 1} of ${total} · checking`}
          strong="Tap to check again"
          onPress={() => mover.retry()}
        />
      );
    } else if (needsNewPhoenixHold(run) && (run.failedAt != null || run.cancelledAt != null)) {
      sliderBody = <MoveSliderOff small="Dismiss and confirm a new withdrawal" strong="Phoenix balance must be checked again" />;
    } else if (run.failedAt != null || run.cancelledAt != null) {
      const index = run.failedAt ?? run.cancelledAt ?? 0;
      sliderBody = (
        <MoveRunSlider
          kind="failed"
          small={`Step ${index + 1} of ${total} ${run.failedAt != null ? 'failed' : 'stopped'} · money is safe`}
          strong={`Tap to retry step ${index + 1}`}
          onPress={() => mover.retry()}
        />
      );
    } else {
      const index = Math.min(run.runningStep ?? run.completed, total - 1);
      sliderBody = (
        <MoveRunSlider
          kind="pending"
          small={`Step ${index + 1} of ${total}`}
          strong={mover.phase === 'confirming' ? 'Confirming' : run.steps[index].name}
        />
      );
    }
  } else if (verifyPhoenix && (check?.cap === null || summary.error || summary.summary?.apps.phoenix.status === 'unavailable')) {
    sliderBody = <MoveRunSlider kind="failed" small="Phoenix withdrawal unavailable" strong="Tap to refresh" onPress={summaryRetry} />;
  } else if (verifyPhoenix && displayed && !check) {
    sliderBody = <MoveSliderOff small="Checking Phoenix balance…" strong="" />;
  } else if (quotePlan.ok && signerGap === null) {
    const quoteMatches = quote !== null && !move.refreshing && move.error === null;
    const holdEligible = exactAmount && quoteMatches && !missing && !dataLoading && typedAtomic !== null && maxSpendableAtomic !== null &&
      BigInt(typedAtomic) > 0n && BigInt(typedAtomic) <= BigInt(maxSpendableAtomic);
    sliderBody = (
      <View style={styles.confirmBlock}>
        {quoteMatches ? (
          <View style={styles.receiveLine} accessibilityLabel={`Estimated receive ${formatTokenNumber(quote.receiveUi)} ${currency(toPick.place)}`}>
            <Text style={styles.rowSmall}>Estimated receive</Text>
            <RollingNumber value={`${formatTokenNumber(quote.receiveUi)} ${currency(toPick.place)}`} textStyle={styles.receiveValue} />
          </View>
        ) : null}
        {refreshFailed ? (
          <Pressable onPress={reQuoteTap} accessibilityRole="button" accessibilityLabel="Retry Move quote" style={styles.retryQuote}>
            <Text style={styles.retryQuoteText}>Couldn’t refresh quote · Tap to retry</Text>
          </Pressable>
        ) : null}
        <HoldToConfirm
          label={`Hold to ${verb}`}
          secondaryText={quoteMatches ? `${stepsLabel} · ${formatUsd(quote.fees.totalUsd)} fees · ${quoteTime(quote.timeSeconds)}` : stepsLabel || 'Getting a quote…'}
          eligible={holdEligible}
          intentKey={moveIntentKey}
          busy={move.refreshing || moveHeld}
          onConfirm={onMoveConfirm}
          alternativeLabel={`Confirm ${verb}`}
        />
      </View>
    );
  } else if (signerGap !== null) {
    // The wallet cannot sign a step (#1061): the off tile's two lines, before
    // the swipe (mock "3. Move" > "Not possible", the same tile, new copy).
    sliderBody = <MoveSliderOff small="Not possible · This wallet can't sign this move" strong="Connect a different wallet" />;
  } else {
    const reason = quotePlan.ok ? null : quotePlan.reason;
    const small = reason !== null ? reason.line : moveNotPossibleLine(move.error);
    const strong = reason !== null ? reason.strong : 'Try a different amount';
    // A plan refused for lack of SOL shows the wallet's address with a copy
    // button where the small line would be.
    const copyAddress = reason?.needsSol && solanaAddress ? solanaAddress : undefined;
    sliderBody = <MoveSliderOff small={small} strong={strong} copyAddress={copyAddress} />;
  }

  // A list's rows for one side: the groups (mock), each row's small line,
  // gold outline, dim and lock, wired to the pick.
  const rowsFor = (side: 'from' | 'to', list: MoveOption[]): ReactNode[] =>
    list.map((option) => {
      const pick = side === 'from' ? fromPick : toPick;
      const other = side === 'from' ? toPick : fromPick;
      const selected = !(missing && side === 'from') && samePlace(pick.place, option.place as MovePlace);
      const locked = pick.prefilled && selected;
      const checkedRow = side === 'from' && option.id === 'phoenix' && verifyPhoenix;
      const balance = checkedRow ? fromBalanceUi : option.balanceUsd;
      const appAmount = balance == null ? '—' : formatTokenNumber(balance);
      const dim = (checkedRow && !balance) || idOf(other.place) === option.id && (side === 'to' || !!picks.to) || (
        side === 'from'
          ? option.place.kind === 'app'
            ? (option as MoveSourceOption).disabled
            : (holdingUi(option.place.kind === 'token' ? option.place.token : null) ?? 0) === 0
          : false);
      const small =
        side === 'from'
          ? dataLoading
            ? 'Loading…'
            : locked
              ? `Prefilled · ${option.place.kind === 'app' ? `${appAmount} ${USDC.symbol}` : formatTokenNumber(holdingUi(option.place.token) ?? 0)}`
              : option.place.kind === 'app'
                ? `${appAmount} ${USDC.symbol}`
                : formatTokenNumber(holdingUi(option.place.token) ?? 0)
            : locked
              ? 'Prefilled'
              : option.place.kind === 'app'
                ? 'Deposit'
                : 'Solana';
      return (
        <MoveRow
          key={`${side}:${option.id}:${option.place.kind === 'token' ? `${option.place.token.balanceAtomic ?? ''}:${option.place.token.decimals}` : ''}`}
          side={side}
          app={option.place.kind === 'app' ? option.place.app : null}
          token={option.place.kind === 'token' ? option.place.token : null}
          name={option.place.kind === 'app' ? option.name + ' · ' + currency(option.place) : option.name}
          small={option.place.kind === 'app' ? small.replace('USDC', currency(option.place)) : small}
          selected={selected}
          dim={dim}
          locked={locked}
          runLocked={moveHeld}
          onSelect={dim || moveHeld ? undefined : () => {pickRow(side, option.place as MovePlace, option.id); setPicker(null);}}
        />
      );
    });

  if (!wallet.connected) {
    return <WalletNotConnectedPanel onConnect={onConnect ?? (() => undefined)} />;
  }

  if (picker && !run) {
    const search = query.trim().toLowerCase();
    const list = (picker === 'from' ? sources : destinations).filter(option =>
      [option.name, option.id, currency(option.place), option.place.kind === 'token' ? 'Solana' : '']
        .some(value => value.toLowerCase().includes(search))
    );
    return <InlinePicker title={picker === 'from' ? 'Move from' : 'Move to'} onClose={closePicker}
      search={<TextInput value={query} onChangeText={setQuery} accessibilityLabel="Search app or token"
        style={{color:color.text,padding:12,backgroundColor:color.card,borderRadius:16}}
        placeholder="Search app or token" placeholderTextColor={color.dim}/>}>
      {!list.length && <Text style={styles.rowSmall}>No matching places</Text>}
      {!!appRowsOf(list).length && <MoveGroup label="Apps" />}
      {rowsFor(picker, appRowsOf(list))}
      {!!heldTokenRows(list).length && <MoveGroup label="Solana" />}
      {rowsFor(picker, heldTokenRows(list))}
    </InlinePicker>;
  }
  const route = run?.steps ?? (quotePlan.ok ? quotePlan.steps : []);
  return (
    <View style={styles.panel} testID="move-panel">
      {prefill?.fromWalletToken && !run ? <State read={walletTokenRead} /> : null}
      {[fromPick, toPick].map(({place,prefilled}, index) => {
        const side = index ? 'To' : 'From';
        const app = place.kind === 'app' ? place.app : null;
        const name = app ? app.charAt(0).toUpperCase()+app.slice(1) : 'Solana';
        const unavailable = !index && missing;
        return <Pressable key={side} accessibilityRole="button" disabled={moveHeld}
          onPress={() => {Keyboard.dismiss(); setQuery(''); setPicker(index ? 'to' : 'from');}}
          style={styles.endpoint}>
          <View style={styles.rowText}>
            <Text style={styles.rowSmall}>{side}{prefilled ? ' · Prefilled' : ''}</Text>
            <Text style={styles.rowName}>{unavailable ? (dataLoading ? 'Loading…' : 'Unavailable') : name}</Text>
          </View>
          {!unavailable && <>
            {place.kind === 'app' ? <SvgXml xml={APP_MARK_SVG[place.app]} width={22} height={22}/> : <SwapTokenAvatar token={place.token}/>}
            <Text style={styles.rowName}>{currency(place)}</Text>
          </>}
          {!moveHeld && <MaterialIcons name="expand-more" color={color.dim} size={18}/>}
        </Pressable>;
      })}
      {route.length > 0 && <Text style={styles.rowSmall}>{route.map(step => step.name).join(' → ')}</Text>}

      <View style={styles.amountBlock}>
        <View style={styles.amountRow}>
          <AmountInput
            inputRef={amountFieldRef}
            value={run != null ? String(run.amountUi) : amount}
            onChangeText={onAmount}
            precision={fromToken.decimals}
            unit={fromSymbol}
            availableText={run === null ? availableText : undefined}
            projectedText={run === null ? projectedText : undefined}
            customKeypad
            showKeypad={amountEditing}
            disabled={moveHeld}
            accessibilityLabel="Move amount"
            onFocus={() => setAmountEditing(true)}
            onBlur={() => setAmountEditing(false)}
            onDismiss={() => { Keyboard.dismiss(); setAmountEditing(false); }}
          />
        </View>
        {run != null && mover.phase === 'done' ? (
          // The chips become a one-line receipt (mock "Done (receipt)").
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            accessibilityLabel={`Receipt: sent ${formatTokenNumber(run.amountUi)} ${sentUnit} · got ${money !== null ? formatTokenNumber(money.amountUi) : '0'} ${money?.symbol ?? ''}`}
            style={styles.runReceipt}
          >
            {'Receipt: sent '}
            <Text style={styles.runReceiptValue}>{`${formatTokenNumber(run.amountUi)} ${sentUnit}`}</Text>
            {' · got '}
            <Text style={styles.runReceiptValue}>{`${money !== null ? formatTokenNumber(money.amountUi) : '0'} ${money?.symbol ?? ''}`}</Text>
          </Text>
        ) : run?.needsOutputReview ? (
          <View style={styles.runMoney}>
            <Text numberOfLines={2} style={styles.runErrorLine}>Could not verify the amount received. The next step is paused.</Text>
            <MoveRunDismiss onDismiss={() => mover.dismiss()} />
          </View>
        ) : run != null && (run.failedAt != null || run.cancelledAt != null) ? (
          // The money line from the run record, and above the slider the
          // stopped line or the step's plain error message — with the Dismiss
          // text button at its right end (#1060).
          <View style={styles.runMoney}>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.runMoneyLine}>
              {'Your '}
              <Text style={styles.runReceiptValue}>{`${formatTokenNumber(money?.amountUi ?? 0)} ${money?.symbol ?? ''}`}</Text>
              {' is in '}
              <Text style={styles.runReceiptValue}>{money?.where ?? ''}</Text>
            </Text>
            <Text numberOfLines={2} style={styles.runErrorLine}>{moveRunErrorLine(run)}</Text>
            <MoveRunDismiss onDismiss={() => mover.dismiss()} />
          </View>
        ) : run != null && run.unknownAt != null && run.nothingToCheck === true ? (
          // The nothing-to-check checking state (#1060): the check tap found
          // no key any check could use, so the balances are the only answer.
          // The line replaces the chips; Dismiss clears the dead run and a
          // new move can start.
          <View style={styles.runMoney}>
            <Text numberOfLines={2} style={styles.runErrorLine}>{NOTHING_TO_CHECK}</Text>
            <MoveRunDismiss onDismiss={() => mover.dismiss()} />
          </View>
        ) : (
          <StretchSlider
            min={0}
            max={100}
            step={1}
            value={percentOfAvailable(typedAtomic, maxSpendableAtomic)}
            shortcuts={[{ label: '25%', value: 25 }, { label: '50%', value: 50 }, { label: '75%', value: 75 }, { label: 'Max', value: 100 }]}
            disabled={moveHeld || maxSpendableAtomic === null || BigInt(maxSpendableAtomic) === 0n}
            onChange={fillPercent}
            formatLabel={(value) => `${value}%`}
          />
        )}
      </View>

      {/* The slider row; the wrapper carries the keyboard lift's measurement
          (#805, the same ref Swap's slider row takes). */}
      <View ref={sliderRowRef} onLayout={onSliderRowLayout} style={styles.sliderRow}>
        {sliderBody}
      </View>
    </View>
  );
}

/** A list's app rows and token rows, for their own groups (the lists arrive
 * app-first, tokens-after, per #1044). */
function appRowsOf(list: MoveOption[]): MoveOption[] {
  return list.filter((option) => option.place.kind === 'app');
}
function heldTokenRows(list: MoveOption[]): MoveOption[] {
  return list.filter((option) => option.place.kind === 'token');
}

const styles = StyleSheet.create({
  endpoint:{flexDirection:'row',alignItems:'center',gap:10,padding:10,backgroundColor:color.card,borderRadius:14},
  panel: {
    minHeight: 380,
    borderRadius: color.composerRadius,
    backgroundColor: color.navy,
    padding: 12,
    gap: 10,
  },
  group: {
    flexShrink: 0,
    height: 18,
    marginTop: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 6,
  },
  groupText: { fontSize: 10, fontFamily: 'monospace', letterSpacing: 0.6, color: color.dim },
  groupRule: { flex: 1, height: 1, backgroundColor: color.border },
  row: {
    height: 38,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
  },
  // The selected row (mock .mv-row.on): the gold 1.5 inset ring on #FFD16618.
  rowSelected: {
    backgroundColor: `${color.gold}18`,
    borderWidth: 1.5,
    borderColor: color.gold,
  },
  rowDim: { opacity: 0.35 },
  // An app's brand mark (mock .mk): a 24 chip on the card colour.
  appMark: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: color.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  rowName: { color: color.text, fontSize: 13, fontWeight: '600' },
  rowSmall: { color: color.dim, fontSize: 10.5, fontFamily: 'monospace' },
  // The amount block (mock .mv-amt): hairline top around the shared keypad and slider.
  amountBlock: { marginTop: 2, borderTopWidth: 1, borderTopColor: color.border, paddingTop: 10 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  confirmBlock: { gap: 8 },
  receiveLine: { minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  receiveValue: { color: color.text, fontSize: 14, fontWeight: '600', textAlign: 'right' },
  retryQuote: { alignSelf: 'center', paddingVertical: 4 },
  retryQuoteText: { color: color.gold, fontSize: 11, textDecorationLine: 'underline' },
  sliderRow: { marginTop: 4 },
  // The run slider (mock .swipe.pending/.done/.failed — the same 54-tall
  // track, 46 thumb and copy shapes as Swap's status slider).
  runSlider: {
    height: 54,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: 12,
    backgroundColor: color.card,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
    gap: 8,
  },
  runSliderFailed: { borderColor: color.error },
  runSliderDone: { borderColor: color.positive },
  runCopy: { flex: 1, alignItems: 'flex-start', gap: 3, paddingHorizontal: 8 },
  runSmall: { color: color.dim, fontSize: 10.5, fontWeight: '500', fontFamily: 'monospace', letterSpacing: 0.6, textTransform: 'uppercase' },
  runStrong: { fontSize: 14, fontWeight: '600', color: color.text },
  runStrongError: { color: color.error },
  runThumb: { width: 46, height: 46, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  runThumbBusy: { backgroundColor: color.card, borderWidth: 1.5, borderColor: color.gold },
  runThumbDone: { backgroundColor: color.positive },
  runThumbFailed: { backgroundColor: color.card, borderWidth: 1.5, borderColor: color.error },
  // The receipt line (mock .rcpt in place of the chips; Swap's receipt row).
  runReceipt: { color: color.dim, fontSize: 11, fontFamily: 'monospace', marginTop: 8, minHeight: 26, lineHeight: 26, textAlign: 'center' },
  runReceiptValue: { color: color.text, fontWeight: '500' },
  runMoney: { gap: 2, marginTop: 8 },
  runMoneyLine: { color: color.dim, fontSize: 11, fontFamily: 'monospace', minHeight: 13, lineHeight: 13, textAlign: 'center' },
  runErrorLine: { color: color.dim, fontSize: 10.5, fontFamily: 'monospace', textAlign: 'center' },
  runDismiss: { position: 'absolute', right: 0, bottom: 0 },
  runDismissText: { color: color.dim, fontSize: 10.5, fontFamily: 'monospace', textDecorationLine: 'underline' },
  // The off slider (mock .swipe.off): the same 54-tall track dimmed, with the
  // slashed thumb on the card colour and the reason pair.
  offSlider: {
    height: 54,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.card,
    opacity: 0.55,
    overflow: 'hidden',
  },
  offThumb: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: color.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offCopy: {
    ...StyleSheet.absoluteFillObject,
    paddingLeft: 62,
    paddingRight: 12,
    justifyContent: 'center',
    gap: 3,
  },
  offSmall: { color: color.dim, fontSize: 10.5, fontWeight: '500', fontFamily: 'monospace', letterSpacing: 0.6 },
  offAddress: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  offStrong: { color: color.dim, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
