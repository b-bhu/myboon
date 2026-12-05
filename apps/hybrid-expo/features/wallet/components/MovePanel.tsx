import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import {
  heldTokensFromBalances,
  SOL,
  SOL_FEE_RESERVE_LAMPORTS,
  TOKEN_SEARCH_DEBOUNCE_MS,
  USDC,
} from '@/features/swap/useSwapController';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { SwapTokenPicker } from '@/features/swap/components/SwapTokenPicker';
import { SwipeToConfirm } from '@/features/swap/components/SwipeToConfirm';
import { type SwapSliderFeeSplit, amountFontSize } from '@/features/swap/swap.display';
import { formatUsd, formatTokenNumber } from '@/features/swap/swap.format';
import { formatAtomicAmount, sanitizeAmountInput } from '@/features/swap/swap.math';
import { searchSwapTokens } from '@/features/swap/swap.api';
import { swapTheme as color } from '@/features/swap/swap.theme';
import type { SwapToken } from '@/features/swap/swap.types';
import { useWallet } from '@/hooks/useWallet';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { PACIFICA_MARK_SVG, PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG } from '@/features/home/marketBrandAssets';
import { WalletNotConnectedPanel } from './WalletNotConnectedPanel';
import { walletBalanceClient } from '../wallet.balance-client';
import { WalletSecondarySheet } from '../WalletSecondarySheet';
import {
  moveDestinations,
  moveSourcesFrom,
  planMove,
  type MoveAppKey,
  type MoveOption,
  type MovePlan,
  type MovePlace,
  type MoveSourceOption,
} from '../move/move-plan';
import { useMoveQuote2 } from '../move/useMoveQuote2';
import type { MoveQuote, MoveQuoteTokens } from '../move/move-quote';
import { applyMovePrefill, movePrefillVerb, type MovePrefill } from '../move-prefill';
import { useWalletSummary } from '../useWalletSummary';

/**
 * MovePanel — the Move mode body (issue #1049; mock frames "1. Action panel:
 * four modes, one height" > "Move"; "3. Move" > "Token to app", "Fee split",
 * "Not possible"; "4. Move prefilled from an app" > "Deposit to Polymarket",
 * "Withdraw from Phoenix"; "5. Amount keyboard open" > "Move · typing"), the
 * same dark panel, colours and slider as Swap.
 *
 * Two columns with no chain dial: From ("WHAT YOU HOLD") lists the movable
 * app cash then the held Solana tokens (`moveSourcesFrom`, #1044), To ("WHERE
 * IT GOES") the same apps and tokens plus the "Other token…" row that opens
 * the Swap token sheet (`moveDestinations`). A row equal to the other side's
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
 * (a tap gives the plan a fresh identity and the hook re-quotes). A completed
 * swipe or press calls `onStartMove(plan, quote)` — #1050 wires it (progress,
 * done and failed frames); until then a swipe does nothing. The keyboard-lift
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
  onSelect: (() => void) | undefined;
}) {
  const { side, app, token, name, small, selected, dim, locked, onSelect } = props;
  return (
    <Pressable
      disabled={dim}
      onPress={onSelect}
      style={[styles.row, selected && styles.rowSelected, dim && styles.rowDim]}
      accessibilityRole="button"
      accessibilityLabel={`${side === 'from' ? 'Move from' : 'Move to'} ${name}`}
      accessibilityState={{ selected, disabled: dim }}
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

/** The To list's final prompt row (mock: "Other token…", Search) — opens the
 * Swap token sheet; picking a token there sets To to it. */
function MoveOtherRow({ onOpen }: { onOpen: () => void }) {
  return (
    <Pressable
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel="Move to another token"
      onPress={onOpen}
    >
      <View style={[styles.appMark, styles.otherMark]}>
        <MaterialIcons name="add" size={14} color={color.dim} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowName} numberOfLines={1}>
          Other token…
        </Text>
        <Text style={styles.rowSmall} numberOfLines={1}>
          Search
        </Text>
      </View>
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
function MoveSliderOff({ small, strong }: { small: string; strong: string }) {
  return (
    <View accessible accessibilityLabel={small || strong} accessibilityState={{ disabled: true }} style={styles.offSlider}>
      <View style={styles.offThumb}>
        <MaterialIcons name="block" size={22} color={color.dim} />
      </View>
      <View style={styles.offCopy}>
        {small !== '' ? (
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

export function MovePanel({
  solanaAddress,
  evmAddress,
  onConnect,
  prefill,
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
  /** A side named before Move opened (Deposit fills To, Withdraw fills From). */
  prefill?: MovePrefill;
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
  // The "Other token…" sheet and its search — the same "Your tokens" /
  // search behaviour as Swap's picker.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [tokenQuery, setTokenQuery] = useState('');
  const [tokenResults, setTokenResults] = useState<SwapToken[]>([]);
  const [tokenResultsFor, setTokenResultsFor] = useState('');
  const [tokenLoading, setTokenLoading] = useState(false);
  const [tokenError, setTokenError] = useState(false);
  const [tokenRetryKey, setTokenRetryKey] = useState(0);
  // A tap-requote bumps this, giving the held plan a fresh identity so the
  // quote hook's effect re-runs without changing its content.
  const [reQuote, setReQuote] = useState(0);
  const tokenResultsForRef = useRef('');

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
  }, [wallet.connected, wallet.sessionKey, solanaAddress]);

  // Token search (the swap controller's spec-3.4 pattern): the empty query is
  // the Popular list, fetched once; a typed query follows after a pause.
  useEffect(() => {
    if (!pickerOpen) return;
    const query = tokenQuery.trim();
    if (query === '' && tokenResultsForRef.current === '') {
      setTokenLoading(false);
      return;
    }
    let cancelled = false;
    setTokenLoading(true);
    const timer = setTimeout(
      () => {
        void searchSwapTokens(query)
          .then((results) => {
            if (cancelled) return;
            tokenResultsForRef.current = query;
            setTokenResults(results);
            setTokenResultsFor(query);
            setTokenError(false);
          })
          .catch(() => {
            if (!cancelled) setTokenError(true);
          })
          .finally(() => {
            if (!cancelled) setTokenLoading(false);
          });
      },
      query === '' ? 0 : TOKEN_SEARCH_DEBOUNCE_MS,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pickerOpen, tokenQuery, tokenRetryKey]);

  // The two lists (#1044).
  const sources = useMemo(
    () => moveSourcesFrom(summary.summary, heldTokens ?? []),
    [summary.summary, heldTokens],
  );
  const destinations = useMemo(() => moveDestinations(heldTokens ?? []), [heldTokens]);
  // Solana USDC as a place, held or not (the default To and a prefill's other
  // side land on it; an un-held USDC simply has no row in the lists).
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
  // (The lists' places are app or token; only the To list's `other` row is a
  // mere prompt, so the assertions below never see it.)
  const fromPick = useMemo<SidePick>(
    () =>
      picks.from ??
      {
        place: (picks.to?.prefilled ? usdcPlace : defaultFrom === null ? usdcPlace : (defaultFrom.place as MovePlace)),
        prefilled: false,
      },
    [picks.from, picks.to, defaultFrom, usdcPlace],
  );
  const toPick = useMemo<SidePick>(() => {
    if (picks.to) return picks.to;
    if (picks.from?.prefilled) return { place: usdcPlace, prefilled: false };
    // To = Solana USDC, or Phoenix when From is Solana USDC (the issue's
    // default pair; a prefilled From with an untouched To lands here).
    const fromIsUsdc = fromPick.place.kind === 'token' && fromPick.place.token.address === USDC.address;
    return { place: fromIsUsdc ? { kind: 'app', app: 'phoenix' } : usdcPlace, prefilled: false };
  }, [picks.to, picks.from, fromPick, usdcPlace]);

  const dataLoading = heldTokens === null || (summary.summary === null && summary.loading);
  // Nothing to move: every From balance is 0 (an app's cash, or a token's
  // balance — a token with a balance but no USD price is still something).
  const nothingToMove = useMemo(
    () =>
      sources.every((option) => {
        if (option.place.kind === 'app') return (option.balanceUsd ?? 0) === 0;
        return (holdingUi(heldTokens?.find((token) => token.address === option.id)) ?? 0) === 0;
      }),
    [sources, heldTokens],
  );

  const fromOption = useMemo<MoveSourceOption | null>(
    () => sources.find((option) => idOf(option.place as MovePlace) === idOf(fromPick.place)) ?? null,
    [sources, fromPick],
  );
  const fromHolding = useMemo<SwapToken | null>(() => {
    const place = fromPick.place;
    if (place.kind !== 'token') return null;
    return heldTokens?.find((token) => token.address === place.token.address) ?? null;
  }, [fromPick, heldTokens]);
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

  // The wallet's SOL, as typed; the planner's fee check reads it.
  const solBalanceUi = useMemo<number | null>(
    () => holdingUi(heldTokens?.find((token) => token.address === SOL.address)),
    [heldTokens],
  );

  const plan = useMemo<MovePlan>(() => {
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
  }, [dataLoading, nothingToMove, fromPick, toPick, amount, amountUsd, fromBalanceUi, solBalanceUi]);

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

  const pickRow = useCallback((side: 'from' | 'to', place: MovePlace, id: string) => {
    setPicks((current) => {
      const selected = current[side];
      // Re-picking the selected row changes nothing (a prefilled row keeps
      // its tag until ANOTHER row on that side gets picked).
      if (selected && idOf(selected.place) === id) return current;
      return { ...current, [side]: { place, prefilled: false } };
    });
    if (side === 'from') {
      // The typed amount is in the From unit; match the new unit's decimals
      // (Swap re-sanitizes the typed amount on a token change the same way).
      const decimals = place.kind === 'app' ? USDC.decimals : place.token.decimals;
      setAmount((typed) => sanitizeAmountInput(typed, decimals));
    }
  }, []);
  const pickOtherToken = useCallback((token: SwapToken) => {
    setPicks((current) => {
      if (current.to && idOf(current.to.place) === token.address) return current;
      return { ...current, to: { place: { kind: 'token', token }, prefilled: false } };
    });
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

  // A completed swipe or press: normally the move start (#1050 wires it), but
  // after a failed refresh the surface re-quotes instead (the issue's rule:
  // tap re-quotes, the last quote stays).
  const onSliderConfirm = useCallback(() => {
    if (refreshFailed) {
      reQuoteTap();
      return;
    }
    if (quotePlan.ok && move.quote !== null) onStartMove?.(quotePlan, move.quote);
  }, [refreshFailed, reQuoteTap, quotePlan, move.quote, onStartMove]);

  const openPicker = useCallback(() => {
    setTokenQuery('');
    tokenResultsForRef.current = '';
    setPickerOpen(true);
  }, []);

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

  // The slider body: the SwipeToConfirm row when the plan can run (quoted, or
  // waiting for its first quote), the grey ⊘ tile for every off state — a
  // planner rejection, or a first quote attempt that came back unavailable.
  let sliderBody: ReactNode;
  if (quotePlan.ok && move.error === null) {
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
  } else {
    const reason = quotePlan.ok ? null : quotePlan.reason;
    const small = reason !== null ? reason.line : `Not possible · ${move.error ?? ''}`;
    const strong = reason !== null ? reason.strong : 'Try a different amount';
    sliderBody = <MoveSliderOff small={small} strong={strong} />;
  }

  // A list's rows for one side: the groups (mock), each row's small line,
  // gold outline, dim and lock, wired to the pick.
  const rowsFor = (side: 'from' | 'to', list: MoveOption[]): ReactNode[] =>
    list.map((option) => {
      const pick = side === 'from' ? fromPick : toPick;
      const other = side === 'from' ? toPick : fromPick;
      const selected = idOf(pick.place) === option.id;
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
          onSelect={dim ? undefined : () => pickRow(side, option.place as MovePlace, option.id)}
        />
      );
    });

  return (
    <View style={styles.panel} testID="move-panel">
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
        {/* The rows row: two scrollable columns, the wire node between them. */}
        <View style={styles.bayRows}>
          <ScrollView style={styles.rows} showsVerticalScrollIndicator={false}>
            <MoveGroup label="APPS" />
            {rowsFor('from', appRowsOf(sources))}
            <MoveGroup label="SOLANA WALLET" />
            {rowsFor('from', heldTokenRows(sources))}
          </ScrollView>
          <View style={styles.wireCol}>
            <MoveWireNode />
          </View>
          <ScrollView style={styles.rows} showsVerticalScrollIndicator={false}>
            <MoveGroup label="APPS" />
            {rowsFor('to', appRowsOf(destinations))}
            <MoveGroup label="SOLANA WALLET" />
            {rowsFor('to', heldTokenRows(destinations))}
            <MoveOtherRow onOpen={openPicker} />
          </ScrollView>
        </View>
      </View>

      <View style={styles.amountBlock}>
        <View style={styles.amountRow}>
          <TextInput
            ref={amountFieldRef}
            value={amount}
            onChangeText={onAmount}
            keyboardType="decimal-pad"
            returnKeyType="done"
            placeholder="0"
            placeholderTextColor={color.placeholder}
            style={[styles.amount, { fontSize: amountFontSize(amount === '' ? '0' : amount) }]}
            accessibilityLabel="Move amount"
          />
          <Text style={styles.unit}>{fromSymbol}</Text>
        </View>
        <View style={styles.chips}>
          {[
            { label: '25%', percent: 25 },
            { label: '50%', percent: 50 },
            { label: '75%', percent: 75 },
            { label: 'Max', percent: 100 },
          ].map((chip) => (
            <Pressable
              key={chip.label}
              style={styles.chip}
              accessibilityRole="button"
              accessibilityLabel={`Move ${chip.label} of the From balance`}
              onPress={() => fillChip(chip.percent)}
            >
              <Text style={styles.chipLabel}>{chip.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* The slider row; the wrapper carries the keyboard lift's measurement
          (#805, the same ref Swap's slider row takes). */}
      <View ref={sliderRowRef} onLayout={onSliderRowLayout} style={styles.sliderRow}>
        {sliderBody}
      </View>

      <WalletSecondarySheet
        visible={pickerOpen}
        title="Choose Move asset"
        onClose={() => setPickerOpen(false)}
      >
        <SwapTokenPicker
          query={tokenQuery}
          onQuery={setTokenQuery}
          loading={tokenLoading}
          error={tokenError}
          held={heldTokens ?? []}
          remote={tokenResults}
          remoteFor={tokenResultsFor}
          onRetry={() => setTokenRetryKey((value) => value + 1)}
          onSelect={(token) => {
            setPickerOpen(false);
            pickOtherToken(token);
          }}
        />
      </WalletSecondarySheet>
    </View>
  );
}

/** The wire node between the columns (mock .wire .node): the gold ring on the
 * panel colour, the sides' link — a link, not a control (the flip action is
 * not in this unit's contract). */
function MoveWireNode(): ReactNode {
  return (
    <View style={styles.node}>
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
  // The wire column between the rows; the node sits at the rows' natural centre.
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
  otherMark: { borderRadius: 12, borderWidth: 0.5, borderColor: color.border },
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
  offStrong: { color: color.dim, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
});
