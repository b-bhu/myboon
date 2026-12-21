import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import {
  heldTokensFromBalances,
  SOL,
  SOL_FEE_RESERVE_LAMPORTS,
  USDC,
} from '@/features/swap/useSwapController';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { SwipeToConfirm } from '@/features/swap/components/SwipeToConfirm';
import { type SwapSliderFeeSplit, amountFontSize, formatTook } from '@/features/swap/swap.display';
import { formatUsd, formatTokenNumber } from '@/features/swap/swap.format';
import { formatAtomicAmount, sanitizeAmountInput } from '@/features/swap/swap.math';
import { swapTheme as color } from '@/features/swap/swap.theme';
import type { SwapToken } from '@/features/swap/swap.types';
import { useWallet } from '@/hooks/useWallet';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { PACIFICA_MARK_SVG, PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG } from '@/features/home/marketBrandAssets';
import { WalletNotConnectedPanel } from './WalletNotConnectedPanel';
import { MoveLinkLine } from './MoveLinkLine';
import { truncateAddress } from './ChainRow';
import { useCopyAddress } from './useCopyAddress';
import { walletBalanceClient } from '../wallet.balance-client';
import {
  moneyLocation,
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
import { useMoveRun } from '../move/useMoveRun';
import { useMoveQuote2 } from '../move/useMoveQuote2';
import { moveTokenRows, walletSolBalanceUi } from '../move/move-token-rows';
import { moveNotPossibleLine } from '../move/move-errors';
import type { MoveQuote, MoveQuoteTokens } from '../move/move-quote';
import { applyMovePrefill, movePrefillVerb, resolveWalletTokenPrefill, type MovePrefill } from '../move-prefill';
import { useWalletSummary } from '../useWalletSummary';
import type { WalletHoldings } from '@myboon/shared/wallet-summary';
import { State, useWalletRead } from './WalletRead';

/**
 * MovePanel — the Move mode body (issue #1049; mock frames "1. Action panel:
 * four modes, one height" > "Move"; "3. Move" > "Token to app", "Fee split",
 * "Not possible"; "4. Move prefilled from an app" > "Deposit to Polymarket",
 * "Withdraw from Phoenix"; "5. Amount keyboard open" > "Move · typing"), the
 * same dark panel, colours and slider as Swap.
 *
 * Two columns with no chain dial: From ("WHAT YOU HOLD") lists the movable
 * app cash then the held Solana tokens (`moveSourcesFrom`, #1044), To ("WHERE
 * IT GOES") the three apps plus SOL and USDC only (`moveDestinations`; no
 * "Other token…" row, a move ends in an app, SOL or USDC). A row equal to the other side's
 * pick, or a From row with balance 0, is dimmed and not tappable. Defaults:
 * From = the From option with the highest USD balance, To = Solana USDC (or
 * Phoenix when From is Solana USDC); a prefilled app row (move-prefill.ts,
 * the #1049 shape) arrives tagged "Prefilled" with a lock and stays selected
 * until the user picks another row on that side.
 *
 * The amount uses Swap's input rules (`sanitizeAmountInput`, ".02" →
 * "0.02"), shows the From unit (USDC for apps) and 25/50/75/Max chips that
 * fill that share of the From balance (Max = the full balance, minus Swap's
 * 0.005 SOL reserve on SOL). The slider plans with `planMove` and quotes with
 * `useMoveQuote2` (#1048): the small line is "<n> step(s) · $<total> fees ·
 * ~<time>", the ⓘ flips it to the fee split, a planner rejection or a
 * `MoveQuoteUnavailable` turns the slider off with the reason pair, and a
 * failed refresh keeps the last quote with "Couldn't refresh · tap to retry"
 * (a tap gives the plan a fresh identity and the hook re-quotes). A
 * completed swipe starts the move in the module-level run store
 * (move-run-store.ts + useMoveRun.ts, #1050): the run owns the panel from
 * then on — lists and chips lock, the slider carries the step (Confirming
 * while the wallet prompt is open), the receipt replaces the chips when it
 * completes, a failed or stopped step shows where the money is with a retry,
 * and an unknown step opens the checking state whose tap re-checks. While a
 * move runs the panel reports it through `onBusyChange` (#1063), and
 * HomeWalletOverview locks the mode switch on that — the mock's "Locked
 * while a move is pending." A gold link line (#1063, the mock's `.wire` /
 * `drawWires`) joins the two picked rows through the 20px gutter, each end
 * clamped to its list's visible top/bottom edge, with the Move node on the
 * line halfway between the two ends. The
 * keyboard-lift
 * refs are the Wallet's own (#805, as Swap uses them): tapping the amount
 * lifts the panel so the slider stays visible above the keyboard.
 */

// The three apps' brand marks, the same SVGs the Portfolio cards draw (#842).
const APP_MARK_SVG: Record<MoveAppKey, string> = {
  polymarket: POLYMARKET_MARK_SVG,
  phoenix: PHOENIX_MARK_SVG,
  pacifica: PACIFICA_MARK_SVG,
};

/**
 * `SwipeToConfirm` always needs a token for its default copy; Move always
 * passes the `slider` input instead, so a stable placeholder is enough.
 */
const SWIPE_TOKEN: SwapToken = { address: 'move-slider', symbol: 'USDC', name: 'USD Coin', decimals: 6 };

/** One side's pick: the place, and whether it is still a prefill. */
interface SidePick {
  place: MovePlace;
  prefilled: boolean;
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
  /** Wire tracking (#1063): the row's box within its list's content. */
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { side, app, token, name, small, selected, dim, locked, runLocked, onSelect, onLayout } = props;
  return (
    <Pressable
      disabled={dim || runLocked === true}
      onPress={onSelect}
      onLayout={onLayout}
      style={[styles.row, selected && styles.rowSelected, dim && styles.rowDim]}
      accessibilityRole="button"
      accessibilityLabel={`${side === 'from' ? 'Move from' : 'Move to'} ${name}`}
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
  /** Home's shared holdings read for exact token-prefill resolution. */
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
  const mover = useMoveRun({ solanaAddress, wallet, poly });
  const run = mover.run;
  const moveHeld = run !== null;

  // A tap-requote bumps this, giving the held plan a fresh identity so the
  // quote hook's effect re-runs without changing its content.
  const [reQuote, setReQuote] = useState(0);

  // The link line's live geometry (#1063, the mock's drawWires): the rows
  // row's size (the line's coordinate space), each list's scroll offset and
  // every row's box within its list's content. With the picks these give the
  // two line ends — clamped to their lists' visible edges — on every scroll,
  // pick and layout.
  const [rowsGeom, setRowsGeom] = useState({ width: 0, height: 0 });
  const [listScroll, setListScroll] = useState({ from: 0, to: 0 });
  const [rowBoxes, setRowBoxes] = useState<Record<string, { y: number; h: number }>>({});
  const trackRow = useCallback((key: string, box: { y: number; h: number }) => {
    setRowBoxes((boxes) => {
      const seen = boxes[key];
      if (seen != null && seen.y === box.y && seen.h === box.h) return boxes;
      return { ...boxes, [key]: box };
    });
  }, []);
  const onRowsLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setRowsGeom((geom) => (geom.width === width && geom.height === height ? geom : { width, height }));
  }, []);
  const onFromScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    setListScroll((scroll) => (scroll.from === y ? scroll : { ...scroll, from: y }));
  }, []);
  const onToScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    setListScroll((scroll) => (scroll.to === y ? scroll : { ...scroll, to: y }));
  }, []);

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
  const resolvedWalletToken = useMemo(() => {
    const target = prefill?.fromWalletToken;
    return target ? resolveWalletTokenPrefill(target, walletTokenRead.data, heldTokens ?? []) : null;
  }, [prefill?.fromWalletToken, walletTokenRead.data, heldTokens]);
  const walletTokenPrefillLoading = Boolean(prefill?.fromWalletToken) &&
    (heldTokens === null || walletTokenRead.loading);
  const walletTokenPrefillUnavailable = Boolean(prefill?.fromWalletToken) && !walletTokenPrefillLoading &&
    (resolvedWalletToken === null || !walletTokens.some((token) => token.address === resolvedWalletToken.address));
  const sources = useMemo(() => moveSourcesFrom(summary.summary, walletTokens), [summary.summary, walletTokens]);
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
  const fromPick = useMemo<SidePick>(
    () =>
      picks.from ??
      {
        place: prefill?.fromWalletToken && resolvedWalletToken
          ? { kind: 'token', token: resolvedWalletToken }
          : (picks.to?.prefilled ? usdcPlace : defaultFrom === null ? usdcPlace : (defaultFrom.place as MovePlace)),
        prefilled: Boolean(prefill?.fromWalletToken && resolvedWalletToken),
      },
    [picks.from, picks.to, defaultFrom, usdcPlace, prefill?.fromWalletToken, resolvedWalletToken],
  );
  const toPick = useMemo<SidePick>(() => {
    if (picks.to) return picks.to;
    if (picks.from?.prefilled) return { place: usdcPlace, prefilled: false };
    // To = Solana USDC, or Phoenix when From is Solana USDC (the issue's
    // default pair; a prefilled From with an untouched To lands here).
    const fromIsUsdc = fromPick.place.kind === 'token' && fromPick.place.token.address === USDC.address;
    return { place: fromIsUsdc ? { kind: 'app', app: 'phoenix' } : usdcPlace, prefilled: false };
  }, [picks.to, picks.from, fromPick, usdcPlace]);

  const dataLoading = heldTokens === null || (summary.summary === null && summary.loading) || walletTokenPrefillLoading;
  // Nothing to move: every From balance is 0 (an app's cash, or a listed
  // token's balance — #1063 lists only priced tokens, SOL and USDC).
  const nothingToMove = useMemo(
    () =>
      sources.every((option) => {
        if (option.place.kind === 'app') return (option.balanceUsd ?? 0) === 0;
        return (holdingUi(heldTokens?.find((token) => token.address === option.id)) ?? 0) === 0;
      }),
    [sources, heldTokens],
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
  const fromSymbol = fromPick.place.kind === 'app' ? USDC.symbol : fromPick.place.token.symbol;
  const fromToken = fromPick.place.kind === 'app' ? USDC : fromPick.place.token;
  const fromBalanceUi = useMemo<number | null>(() => {
    if (fromPick.place.kind === 'app') return fromOption?.balanceUsd ?? null;
    return holdingUi(fromHolding);
  }, [fromPick, fromOption, fromHolding]);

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
    if (walletTokenPrefillUnavailable && picks.from === null) {
      return { ok: false, reason: { line: 'Selected token unavailable', strong: 'Choose a held token' } };
    }
    if (dataLoading) return { ok: false, reason: { line: 'Enter an amount', strong: '' } };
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
  }, [walletTokenPrefillUnavailable, picks.from, dataLoading, nothingToMove, fromPick, toPick, amount, amountUsd, fromBalanceUi, solBalanceUi]);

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
  const move = useMoveQuote2(quotePlan, amount, {
    tokens: quoteTokens,
    recipients: {
      solana: solanaAddress ?? undefined,
      polymarket: poly.tradingAddress ?? poly.polygonAddress ?? undefined,
    },
  });

  // A refresh failure keeps the last quote; its numbers stay on the slider
  // with the retry line until a tap asks for a fresh quote.
  const refreshFailed = move.quote !== null && move.error !== null && !move.refreshing;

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
    onBusyChange?.(moveBusy);
  }, [moveBusy, onBusyChange]);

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

  // The chips fill that share of the From balance (Max = the full balance;
  // for SOL keep Swap's 0.005 reserve — the controller's balancePercent rule).
  const fillChip = useCallback(
    (percent: number) => {
      if (fromPick.place.kind === 'app') {
        const cash = fromOption?.balanceUsd;
        if (cash == null || cash <= 0) return;
        // The app unit is USDC (6 decimals): the exact share, then read back
        // with Swap's trimmed formatter so the field shows "60", not
        // "60.000000" — the controller's balancePercent behaves the same.
        const share = (cash * (percent / 100)).toFixed(6);
        const atomic = share.replace('.', '');
        setAmount(sanitizeAmountInput(formatAtomicAmount(atomic, USDC.decimals, USDC.decimals), USDC.decimals));
        return;
      }
      if (fromHolding === null || fromHolding.balanceAtomic === undefined || !/^\d+$/.test(fromHolding.balanceAtomic)) {
        return;
      }
      const balance = BigInt(fromHolding.balanceAtomic);
      const spendable =
        fromHolding.address === SOL.address
          ? balance > SOL_FEE_RESERVE_LAMPORTS
            ? balance - SOL_FEE_RESERVE_LAMPORTS
            : 0n
          : balance;
      if (spendable === 0n) return;
      const share = ((spendable * BigInt(percent)) / 100n).toString();
      setAmount(sanitizeAmountInput(formatAtomicAmount(share, fromToken.decimals, fromToken.decimals), fromToken.decimals));
    },
    [fromPick, fromOption, fromHolding, fromToken.decimals],
  );

  const reQuoteTap = useCallback(() => setReQuote((value) => value + 1), []);

  // A completed swipe or press: normally the move start (the run store takes
  // the plan, the quote and the picks), but after a failed refresh the
  // surface re-quotes instead (the issue's rule: tap re-quotes, the last
  // quote stays).
  const onSliderConfirm = useCallback(() => {
    if (refreshFailed) {
      reQuoteTap();
      return;
    }
    if (quotePlan.ok && move.quote !== null) {
      // The #1049 seam first (a caller may listen), then the run store starts.
      onStartMove?.(quotePlan, move.quote);
      mover.start(quotePlan, move.quote, fromPick.place, toPick.place, Number(amount.trim()));
    }
  }, [refreshFailed, reQuoteTap, quotePlan, move.quote, onStartMove, mover, fromPick, toPick, amount]);

  // The link line's two ends (#1063, the mock's drawWires): from the picked
  // From row's right edge — the column's edge, the rows fill it — to the
  // picked To row's left edge, at each row's clamped middle height. The mock:
  // `clamp = y => Math.max(rowsTop + 14, Math.min(height - 4, y))`; ours sits
  // in the rows row's own space (its top is 0). No line while an end's row is
  // not on screen: no geometry yet, or a pick the lists do not show.
  const fromBox = rowBoxes[`from:${idOf(fromPick.place)}`];
  const toBox = rowBoxes[`to:${idOf(toPick.place)}`];
  const colWidth = rowsGeom.width > 20 ? (rowsGeom.width - 20) / 2 : 0;
  const clampEnd = (y: number) => Math.max(14, Math.min(rowsGeom.height - 4, y));
  const wire =
    fromBox != null && toBox != null && colWidth > 0 && rowsGeom.height > 0
      ? {
          from: { x: colWidth, y: clampEnd(fromBox.y - listScroll.from + fromBox.h / 2) },
          to: { x: colWidth + 20, y: clampEnd(toBox.y - listScroll.to + toBox.h / 2) },
        }
      : null;
  // The node's seat on the line, halfway between the two ends (the mock's
  // `((clamp(y1) + clamp(y2)) / 2 - 11)`), centred in the rows row when there
  // is no line; nothing until the first layout knows the rows row's size.
  const nodeTop = wire !== null ? (wire.from.y + wire.to.y) / 2 - 11 : rowsGeom.height >= 22 ? (rowsGeom.height - 22) / 2 : null;

  if (!wallet.connected) {
    return <WalletNotConnectedPanel onConnect={onConnect ?? (() => undefined)} />;
  }

  const verb = movePrefillVerb(picks);
  // The slider's lines. Quoted: "<n> step(s) · $<total> fees · ~<time>" over
  // "Swipe to <verb> <amount> <unit> → ≈<receive> <receiveSymbol>". A refresh
  // in flight dims the same numbers (`refreshing` → disabled); a refresh
  // failure swaps the small line for the retry line and keeps the strong one.
  // No quote and no failure (first load): the steps over the plain verb.
  const quote = move.quote;
  const stepsLabel = quotePlan.ok ? `${quotePlan.steps.length} step${quotePlan.steps.length === 1 ? '' : 's'}` : '';
  const strongLine =
    quote !== null
      ? `Swipe to ${verb} ${amount === '' ? '0' : amount} ${fromSymbol} → ≈${formatTokenNumber(quote.receiveUi)} ${quote.receiveSymbol}`
      : `Swipe to ${verb}`;
  const feeSplit: SwapSliderFeeSplit | null =
    quote !== null
      ? {
          execution: formatUsd(quote.fees.networkUsd),
          app: formatUsd(quote.fees.appUsd),
          swap: formatUsd(quote.fees.swapUsd),
        }
      : null;

  // The run's own numbers: where the money sits, the receipt's sent and got.
  const money = moveHeld && run ? moneyLocation(run) : null;
  const sentUnit = run != null && run.from.kind === 'token' ? run.from.token.symbol : 'USDC';

  // The signer gap (#1061): every plan step's signer present, else this
  // wallet cannot run the move — the slider stays off and says so before the
  // swipe (a mid-run guard would leave the user holding unasked-for USDC).
  const signerGap = moveSignerGap(quotePlan, {
    signTransaction: typeof wallet.signTransaction === 'function',
    signAndSendTransaction: typeof wallet.signAndSendTransaction === 'function',
    signMessage: typeof wallet.signMessage === 'function',
    polymarketClient: poly.client != null,
  });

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
  } else if (quotePlan.ok && move.error === null && signerGap === null) {
    sliderBody = (
      <SwipeToConfirm
        receiveAmount={quote !== null ? formatTokenNumber(quote.receiveUi) : '0'}
        outputToken={SWIPE_TOKEN}
        onComplete={onSliderConfirm}
        disabled={move.refreshing}
        slider={{
          state: 'idle',
          route: refreshFailed ? "Couldn't refresh · tap to retry" : stepsLabel === '' ? null : stepsLabel,
          fees: quote !== null && !refreshFailed ? formatUsd(quote.fees.totalUsd) : null,
          time: quote !== null && !refreshFailed ? quoteTime(quote.timeSeconds) : null,
          action: strongLine,
          feeSplit,
        }}
      />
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
      const selected = samePlace(pick.place, option.place as MovePlace);
      const locked = pick.prefilled && selected;
      const dim =
        side === 'from'
          ? option.place.kind === 'app'
            ? (option as MoveSourceOption).disabled
            : (holdingUi(heldTokens?.find((token) => token.address === option.id)) ?? 0) === 0
          : idOf(other.place) === option.id;
      const small =
        side === 'from'
          ? dataLoading
            ? 'Loading…'
            : locked
              ? `Prefilled · ${option.place.kind === 'app' ? `${formatTokenNumber(option.balanceUsd ?? 0)} ${USDC.symbol}` : formatTokenNumber(holdingUi(heldTokens?.find((token) => token.address === option.id)) ?? 0)}`
              : option.place.kind === 'app'
                ? `${formatTokenNumber(option.balanceUsd ?? 0)} ${USDC.symbol}`
                : formatTokenNumber(holdingUi(heldTokens?.find((token) => token.address === option.id)) ?? 0)
            : locked
              ? 'Prefilled'
              : option.place.kind === 'app'
                ? 'Deposit'
                : 'Solana';
      return (
        <MoveRow
          key={`${side}:${option.id}`}
          side={side}
          app={option.place.kind === 'app' ? option.place.app : null}
          token={option.place.kind === 'token' ? option.place.token : null}
          name={option.name}
          small={small}
          selected={selected}
          dim={dim}
          locked={locked}
          runLocked={moveHeld}
          onSelect={dim || moveHeld ? undefined : () => pickRow(side, option.place as MovePlace, option.id)}
          onLayout={(event) => trackRow(`${side}:${option.id}`, { y: event.nativeEvent.layout.y, h: event.nativeEvent.layout.height })}
        />
      );
    });

  return (
    <View style={styles.panel} testID="move-panel">
      {prefill?.fromWalletToken ? <State read={walletTokenRead} /> : null}
      <View style={styles.bay}>
        {/* The header row (mock grid): the two columns and the empty gutter. */}
        <View style={styles.bayHead}>
          <View style={styles.colHead}>
            <Text style={styles.colHeadName}>From</Text>
            <Text style={styles.colHeadSub}>WHAT YOU HOLD</Text>
          </View>
          <View style={styles.wireCol} />
          <View style={styles.colHead}>
            <Text style={styles.colHeadName}>To</Text>
            <Text style={styles.colHeadSub}>WHERE IT GOES</Text>
          </View>
        </View>
        {/* The rows row: two scrollable columns and the 20px gutter; the link
            line (#1063) and the node are overlays above the lists, never a
            touch target, and redraw on scroll, pick and layout. */}
        <View style={styles.bayRows} onLayout={onRowsLayout}>
          <ScrollView
            style={styles.rows}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={onFromScroll}
          >
            <MoveGroup label="APPS" />
            {rowsFor('from', appRowsOf(sources))}
            <MoveGroup label="SOLANA WALLET" />
            {rowsFor('from', heldTokenRows(sources))}
          </ScrollView>
          {/* The 20px wire gutter between the columns (the mock's .wire). */}
          <View style={styles.wireCol} />
          <ScrollView
            style={styles.rows}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={onToScroll}
          >
            <MoveGroup label="APPS" />
            {rowsFor('to', appRowsOf(destinations))}
            <MoveGroup label="SOLANA WALLET" />
            {rowsFor('to', heldTokenRows(destinations))}
          </ScrollView>
          {wire !== null ? (
            <MoveLinkLine width={rowsGeom.width} height={rowsGeom.height} from={wire.from} to={wire.to} />
          ) : null}
          <MoveWireNode top={nodeTop} left={rowsGeom.width > 0 ? rowsGeom.width / 2 - 11 : null} />
        </View>
      </View>

      <View style={styles.amountBlock}>
        <View style={styles.amountRow}>
          <TextInput
            ref={amountFieldRef}
            value={run != null ? String(run.amountUi) : amount}
            onChangeText={onAmount}
            editable={!moveHeld}
            keyboardType="decimal-pad"
            returnKeyType="done"
            placeholder="0"
            placeholderTextColor={color.placeholder}
            style={[styles.amount, { fontSize: amountFontSize(amount === '' ? '0' : amount) }]}
            accessibilityLabel="Move amount"
          />
          <Text style={styles.unit}>{fromSymbol}</Text>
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
          <View style={styles.chips}>
            {[
              { label: '25%', percent: 25 },
              { label: '50%', percent: 50 },
              { label: '75%', percent: 75 },
              { label: 'Max', percent: 100 },
            ].map((chip) => (
              <Pressable
                key={chip.label}
                style={[styles.chip, moveHeld && styles.chipLocked]}
                accessibilityRole="button"
                accessibilityLabel={`Move ${chip.label} of the From balance`}
                accessibilityState={{ disabled: moveHeld }}
                disabled={moveHeld}
                onPress={() => fillChip(chip.percent)}
              >
                <Text style={styles.chipLabel}>{chip.label}</Text>
              </Pressable>
            ))}
          </View>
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

/** The wire node between the columns (mock .wire .node): the gold ring on the
 * panel colour, the sides' link — a link, not a control (the flip action is
 * not in this unit's contract). It sits on the link line, halfway between the
 * two ends (#1063), centred in the rows row when there is no line; nothing
 * until the first layout has measured the rows row. */
function MoveWireNode({ top, left }: { top: number | null; left: number | null }): ReactNode | null {
  if (top == null || left == null) return null;
  return (
    <View style={[styles.node, { position: 'absolute', top, left }]}>
      <MaterialIcons name="swap-horiz" size={12} color={color.gold} />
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
  // The dark action panel, Swap's own composer shape (AssetSwap .stack: 12
  // padding, 14 radius, the fixed 430px action-frame height).
  panel: {
    height: 430,
    borderRadius: color.composerRadius,
    backgroundColor: color.navy,
    padding: 12,
    gap: 10,
  },
  // The two columns + the 20px wire gutter (mock .bay): a header row above
  // the rows row.
  bay: { flex: 1, minHeight: 0, gap: 0 },
  bayHead: { height: 28, flexDirection: 'row' },
  bayRows: { flex: 1, minHeight: 0, flexDirection: 'row', rowGap: 2 },
  colHead: { flex: 1, height: 28, justifyContent: 'center', gap: 1 },
  colHeadName: { color: color.text, fontSize: 13, fontWeight: '600' },
  colHeadSub: { color: color.dim, fontSize: 10, fontFamily: 'monospace', letterSpacing: 0.6 },
  // The 20px wire gutter between the columns (the mock's .wire); the link
  // line and the node are overlays of the rows row (`bayRows`), not children.
  wireCol: { width: 20, justifyContent: 'center', alignItems: 'center' },
  // The wire node (mock .node): a 22 circle on the panel colour, gold ring.
  node: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: color.navy,
    borderWidth: 1.5,
    borderColor: color.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The row list (mock .rows): a column with 2px row gaps, scrollable.
  rows: { flex: 1, minWidth: 0 },
  // The group label (mock .mv-grp: 10px mono uppercase dim + hairline).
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
  // The amount block (mock .mv-amt): hairline top, centered big amount with
  // the unit beside it, then the chips.
  amountBlock: { marginTop: 2, borderTopWidth: 1, borderTopColor: color.border, paddingTop: 10 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  amount: {
    flexShrink: 1,
    minWidth: 40,
    padding: 0,
    textAlign: 'right',
    fontWeight: '600',
    fontFamily: 'monospace',
    letterSpacing: -1.5,
    lineHeight: 36,
    color: color.text,
  },
  unit: { marginLeft: 6, color: color.dim, fontSize: 13, fontWeight: '500' },
  // The chips (mock .chips): centered 26-tall pills.
  chips: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 8 },
  chip: {
    height: 26,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: color.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipLabel: { color: color.dim, fontSize: 12, fontWeight: '600' },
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
  chipLocked: { opacity: 0.4 },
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
