import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import type { ReactNode, RefObject } from 'react';
import {
  Animated,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
} from 'react-native';
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { AmountInput, WalletDigits, type AmountInputHandle } from '@/components/ui/AmountInput';
import Motion, {
  Easing,
  type EntryAnimationsValues,
  withSequence,
  FadeInUp,
  useSharedValue,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';

import { WalletAmountForm, walletRowHeight } from '@/features/wallet/components/WalletAmountForm';
import StretchSlider from '@/components/ui/StretchSlider';
import { parseUiAmountToAtomic, sanitizeAmountInput } from '@/features/swap/swap.math';
import { amountFontSize, formatBalance } from '@/features/swap/swap.display';
import { formatUsd } from '@/features/swap/swap.format';
import { useSwapValueAnimation } from '@/features/swap/swap.motion';
import { swapTheme as color } from '@/features/swap/swap.theme';
import type { SwapController, SwapSizing } from '@/features/swap/useSwapController';
import type { SwapSide, SwapToken } from '@/features/swap/swap.types';

// Chrome draws its own focus ring for `outline-style: auto` whatever the width;
// the mock shows only the caret. React Native's types have no 'none' value.
const webNoFocusRing = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null;

/** Mock .composer at 390 x 844: the action panel is one fixed height. */
export const SWAP_PANEL_HEIGHT = 380;
export const SWAP_CARD_HEIGHT = 98;
export const SWAP_FACTS_HEIGHT = 40;
export const SWAP_SLIDER_HEIGHT = 54;
const PANEL_PADDING = 12;

export type PillBounds = { x: number; y: number; width: number; height: number };

// Reanimated supplies the final window position after the pair/grid switch.
// Keep only the departing pill's measured bounds, never its mounted controls.
export function travelFrom(source: PillBounds, duration: number) {
  return (target: EntryAnimationsValues) => {
    'worklet';
    const x = source.x + source.width / 2 - target.targetGlobalOriginX - target.targetWidth / 2;
    const y = source.y + source.height / 2 - target.targetGlobalOriginY - target.targetHeight / 2;
    const easing = Easing.bezier(0.26, 0.56, 0.26, 1);
    const first = { duration: duration * 0.45, easing };
    const last = { duration: duration * 0.55, easing };
    return {
      initialValues: {
        transform: [
          { translateX: x },
          { translateY: y },
          { scale: source.width / Math.max(1, target.targetWidth) },
        ],
      },
      animations: {
        transform: [
          { translateX: withTiming(0, { duration, easing }) },
          { translateY: withSequence(withTiming(0.45 * y - 12, first), withTiming(0, last)) },
          { scale: withSequence(withTiming(0.96, first), withTiming(1, last)) },
        ],
      },
    };
  };
}

export function SwapTokenAvatar({ token, size = 25 }: { token: SwapToken; size?: number }) {
  const avatarStyle = { width: size, height: size, borderRadius: size / 2 };
  return token.logoURI ? (
    <Image source={token.logoURI} style={[styles.avatar, avatarStyle]} contentFit="cover" />
  ) : (
    <View style={[styles.avatar, styles.avatarFallback, avatarStyle]}>
      <Text style={[styles.avatarLetter, { fontSize: Math.max(8, size * 0.55) }]}>
        {token.symbol.slice(0, 1)}
      </Text>
    </View>
  );
}

/** Controlled presentation: order preparation, signing and submission belong to the controller. */
export function AssetSwap({
  returningSide,
  returnFrom,
  dollars,
  usdTyped,
  priceIssue,
  onRefreshPrice,
  onCurrency,
  onSizing,
  sizing,
  sizingDisabled = false,
  inputToken,
  outputToken,
  amount,
  outputAmount,
  inputUsd,
  outputUsd,
  inputBalance,
  eligibleBalanceAtomic,
  outputBalance,
  /** The receive line's state after the latest confirmed swap: 'polling' while the feed is read
      again (a missing row is loading, not a real zero), 'waiting' past the limit (the line says
      the balance is still updating), null the rest of the time. */
  projected,
  outputBalanceWait = null,
  connected,
  balancesResolved,
  busy,
  receiveDimmed = false,
  fixed = false,
  hidden = false,
  sizingSession,
  onAmount,
  onAmountFocus,
  onAmountBlur,
  onPicker,
  onReverse,
  onBalancePercent,
  payInputRef,
  inputLocked = false,
  outputLocked = false,
  canReverse = true,
  payTag,
  children,
  footer,
}: {
  returnFrom?: PillBounds;
  returningSide?: SwapSide;
  dollars?: string;
  usdTyped?: boolean;
  priceIssue?: 'expired' | 'loading' | 'unavailable';
  onRefreshPrice?: () => void;
  onCurrency?: () => void;
  sizing?: SwapController['sizing'];
  sizingDisabled?: boolean;
  onSizing?: (drag: boolean) => void;
  inputToken: SwapToken;
  outputToken: SwapToken;
  amount: string;
  outputAmount: string;
  inputUsd: number | null;
  outputUsd: number | null;
  inputBalance?: string;
  /** Atomic balance available after protocol reserves, for the sizing slider. */
  eligibleBalanceAtomic?: string;
  outputBalance?: string;
  projected?: { pay: string; receive: string };
  /** The receive line's state after the latest confirmed swap, see the prop above. */
  outputBalanceWait?: null | 'polling' | 'waiting';
  /** A connected wallet shows balances; before they load the line is a short skeleton. */
  connected: boolean;
  balancesResolved: boolean;
  busy: boolean;
  /** The receive number is from an older quote: show it dimmed until the new one lands. */
  receiveDimmed?: boolean;
  /** Wallet-only amount-first pair and percentage shortcuts. */
  fixed?: boolean;
  hidden?: boolean;
  sizingSession?: string;
  onAmount: (amount: string) => void;
  onAmountFocus: (dismiss?: () => void) => void;
  onAmountBlur: () => void;
  onPicker: (side: SwapSide, bounds?: PillBounds) => void;
  onReverse: () => void;
  onBalancePercent: (percent: number) => void;
  payInputRef: RefObject<TextInput | null> | ((node: TextInput | null) => void);
  inputLocked?: boolean;
  outputLocked?: boolean;
  canReverse?: boolean;
  /** Small tag after the pay label, e.g. "From Spot" (wallet.html .pf2). */
  payTag?: string;
  /** The facts row. */
  children?: ReactNode;
  /** The slider. */
  footer?: ReactNode;
}) {
  const [amountFocused, setAmountFocused] = useState(false);
  const { width: windowWidth, height } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState<number>();
  const width = containerWidth ?? windowWidth;
  const replaceOnKey = useRef(false);
  const editor = useRef<AmountInputHandle>(null);
  // A requested percentage is user input. Inferring it from a typed amount would
  // disclose the available balance even when both projected balances are hidden.
  type Choice = { scope: string; percent: number };
  const [choice, setChoice] = useState<Choice | null>(null);
  const scope = JSON.stringify([sizingSession, inputToken.address, outputToken.address, eligibleBalanceAtomic]);
  const usdMode = dollars !== undefined;
  const frozen = usdMode && !!priceIssue;
  // A retained keypad callback points at the current editor ref. Ignore it
  // after a pair, unit or availability transition instead of rerouting a key.
  const session = useMemo(() => ({ scope, usdMode, frozen, busy }), [scope, usdMode, frozen, busy]);
  const current = useRef(session);
  current.current = session;
  const rotation = useSharedValue(0);
  const offset = useSharedValue(0);
  const rowHeight = walletRowHeight(height, amountFocused);
  const pillNodes = useRef<Partial<Record<SwapSide, View | null>>>({});
  const up = useAnimatedStyle(() => {
    const arc = 4 * offset.value * (1 - offset.value);
    return {
      transform: [
        { translateY: rowHeight * offset.value },
        { translateX: -62 * arc },
        { scale: 1 - 0.14 * arc },
      ],
    };
  });
  const down = useAnimatedStyle(() => {
    const arc = 4 * offset.value * (1 - offset.value);
    return {
      transform: [
        { translateY: -rowHeight * offset.value },
        { translateX: 5 * arc },
        { scale: 1 - 0.14 * arc },
      ],
    };
  });
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: rotation.value + 'deg' }] }));
  const previous = useRef([inputToken.address, outputToken.address]);
  useEffect(() => {
    const [pay, receive] = previous.current;
    if (fixed && pay === outputToken.address && receive === inputToken.address) {
      rotation.value = withTiming(rotation.value + 180, {
        duration: 380,
        easing: Easing.bezier(0.2, 0.7, 0.2, 1),
      });
      offset.value = 1;
      offset.value = withTiming(0, { duration: 370, easing: Easing.bezier(0.35, 0, 0.18, 1) });
      replaceOnKey.current = amountFocused;
    }
    previous.current = [inputToken.address, outputToken.address];
  }, [inputToken.address, outputToken.address, fixed, rowHeight, rotation, offset, amountFocused]);

  const [settled, setSettled] = useState('');
  const disabled = sizingDisabled || sizing?.available === false || busy || frozen || !connected || !balancesResolved ||
    !eligibleBalanceAtomic || !/^\d+$/.test(eligibleBalanceAtomic) || BigInt(eligibleBalanceAtomic) === 0n;
  const owner = useMemo(() => ({ scope, hidden, disabled }), [scope, hidden, disabled]);
  // Keep the original callbacks live across their own previews, including
  // the switch from USD to tokens. Every new gesture gets a fresh identity.
  const [generation, nextGesture] = useState(0);
  const revision = sizing?.revision;
  const idle = useMemo(() => ({ owner, amount, dollars, usdTyped, generation, revision }),
    [owner, amount, dollars, usdTyped, generation, revision]);
  const active = useRef<{
    token: typeof idle;
    controller?: SwapSizing;
    choice: Choice | null;
    replaceOnKey: boolean;
    preview?: string;
  } | null>(null);
  const gesture = active.current;
  const drag = !!gesture && gesture.token.owner === owner && (gesture.controller?.current() ?? true);
  const token = drag ? gesture.token : idle;
  const live = useRef<typeof idle | null>(null);
  useLayoutEffect(() => {
    live.current = token;
    if (!drag && active.current) {
      active.current.controller?.finish();
      active.current = null;
      onSizing?.(false);
    }
    return () => { live.current = null; };
  }, [token, drag, onSizing]);
  useLayoutEffect(() => () => {
    if (!active.current) return;
    active.current.controller?.finish();
    onSizing?.(false);
  }, [onSizing]);
  function validSizing(dragging: boolean) {
    if (disabled || live.current !== token) return false;
    const run = active.current;
    if (dragging) return run?.token === token && (run.controller?.current() ?? true);
    return !run && (sizing?.canStart() ?? true);
  }
  function finishSizing() {
    active.current?.controller?.finish();
    live.current = null;
    active.current = null;
    nextGesture((n) => n + 1);
    onSizing?.(false);
  }
  const draft = [inputToken.address, outputToken.address, amount].join('|');
  useEffect(() => {
    if (!fixed || drag) return;
    const timer = setTimeout(() => setSettled(draft), 360);
    return () => clearTimeout(timer);
  }, [draft, fixed, drag]);
  let sizeLabel = '0%';
  let sizePercent = 0;
  let requested: Choice | null = null;
  try {
    const available =
      eligibleBalanceAtomic && /^\d+$/.test(eligibleBalanceAtomic) ? BigInt(eligibleBalanceAtomic) : 0n;
    const entered = hidden && amount === '0' ? 0n : BigInt(parseUiAmountToAtomic(amount || '0', inputToken.decimals));
    if (hidden) {
      if (
        choice?.scope === scope &&
        dollars === undefined &&
        available > 0n &&
        entered === (available * BigInt(choice.percent)) / 100n
      ) {
        requested = choice;
        sizePercent = choice.percent;
        sizeLabel = choice.percent + '%';
      }
    } else if (available > 0n) {
      sizePercent = Number((entered * 10000n) / available) / 100;
      sizeLabel =
        entered > available
          ? 'Over'
          : entered === available
            ? '100%'
            : entered * 100n < available
              ? '<1%'
              : entered * 100n > 99n * available
                ? '>99%'
                : ((entered * 100n) % available ? '≈' : '') + Math.round(sizePercent) + '%';
    } else if (eligibleBalanceAtomic === '0') sizeLabel = 'Over';
  } catch {
    sizePercent = 0;
  }
  useEffect(() => {
    if (choice && !requested) setChoice(null);
  }, [choice, requested]);
  const payMotion = useSwapValueAnimation(amount);
  const receiveMotion = useSwapValueAnimation(outputAmount);

  // The receive side shows a dim "0" until a quote arrives, never a dash.
  const receiveEmpty = outputAmount === '' || outputAmount === '—';
  const receiveShown = receiveEmpty ? '0' : outputAmount;

  const renderCard = (
    side: SwapSide,
    token: SwapToken,
    usd: number | null,
    balance: string | undefined,
    locked: boolean,
  ) => {
    const isPay = side === 'input';
    const shown = isPay ? amount : receiveShown;
    const fontSize = amountFontSize(shown);
    const known = connected && balancesResolved;
    // The receive line after a confirmed swap: while the controller reads the lagging feed
    // again a missing row is loading, not a real zero; past the limit the line says so.
    const receiveWait = isPay ? null : outputBalanceWait;
    const balanceText = !connected
      ? ''
      : balance !== undefined
        ? formatBalance(balance, token.decimals)
        : known && !receiveWait
          ? '0'
          : '';
    const hasBalance = balanceText !== '' && balanceText !== '—';
    const delta =
      !drag &&
      settled === draft &&
      projected &&
      (isPay ? projected.pay : projected.receive);
    const after =
      delta && known && hasBalance && !receiveWait && /^\d+$/.test(balance ?? '0') && /^\d+$/.test(delta)
        ? BigInt(balance ?? '0') + (isPay ? -1n : 1n) * BigInt(delta)
        : null;
    const balanceLoading =
      connected && balance === undefined && (!balancesResolved || receiveWait === 'polling');
    const available = isPay && known && eligibleBalanceAtomic !== undefined
      ? formatBalance(eligibleBalanceAtomic, token.decimals)
      : balanceText;
    const projectedText = after !== null && after >= 0n
      ? balanceText + ' → ' + formatBalance(after.toString(), token.decimals)
      : null;
    const canMax = known && hasBalance && eligibleBalanceAtomic !== undefined &&
      /^\d+$/.test(eligibleBalanceAtomic) && BigInt(eligibleBalanceAtomic) > 0n;
    const fiatText = formatUsd(isPay ? (amount === '' ? null : usd) : receiveEmpty ? null : usd);
    const disabledPick = busy || locked;
    if (fixed) {
      const short = height <= 760;
      const narrow = width <= 355;
      const value = isPay ? (dollars ?? amount) : receiveEmpty ? '0.00' : receiveShown;
      const size = value.length > 9 ? 17 : short ? 22 : Math.max(23, Math.min(29, 0.07 * width));
      const maskBalance = hidden && hasBalance && !receiveWait;
      const projectedBalance = projectedText ?? (available && available + (isPay ? ' available' : ' balance'));
      const refresh = isPay && !!priceIssue && !usdMode;
      const exchange = isPay && !frozen && (refresh ? onRefreshPrice : onCurrency);
      const equivalent = isPay && priceIssue
        ? frozen ? '—' : priceIssue === 'loading' ? 'Refreshing SOL price…' : 'Refresh price'
        : isPay && usdMode ? (amount || '0') + ' SOL' : fiatText || (!amount ? '$0.00' : '—');
      return (
        <>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 12, color: color.dim, includeFontPadding: false }}>
              {isPay ? (dollars !== undefined ? 'Pay · USD' : 'Pay') : 'Receive'} {isPay ? payTag : null}
            </Text>
            {isPay ? (
              <AmountInput
                ref={editor}
                inputRef={payInputRef}
                inlineSize={size}
                currencyPrefix={dollars !== undefined ? '$' : undefined}
                value={value}
                precision={dollars === undefined ? token.decimals : 2}
                customKeypad
                disabled={busy}
                readOnly={frozen}
                accessibilityLabel={'You pay amount in ' + (dollars === undefined ? token.symbol : 'USD')}
                onChangeText={(next) => {
                  if (frozen || current.current !== session) return;
                  replaceOnKey.current = false;
                  setSettled('');
                  setChoice(null);
                  onAmount(next);
                }}
                onFocus={() => {
                  setAmountFocused(true);
                  onAmountFocus(() => editor.current?.dismiss());
                }}
                onBlur={() => {
                  replaceOnKey.current = false;
                  setAmountFocused(false);
                  onAmountBlur();
                }}
                onDismiss={() => {
                  replaceOnKey.current = false;
                  setAmountFocused(false);
                  onAmountBlur();
                }}
              />
            ) : (
              <WalletDigits
                label={'You receive ' + (receiveDimmed ? '0.00' : value) + ' ' + token.symbol}
                value={receiveDimmed ? '0.00' : value}
                ink={color.positive}
                size={size}
              />
            )}
            <Pressable
              disabled={!exchange || busy}
              accessibilityRole={exchange ? 'button' : undefined}
              onPress={() => {
                if (!exchange || busy || current.current !== session) return;
                exchange();
                if (refresh) return;
                replaceOnKey.current = false;
                setChoice(null);
                editor.current?.focus();
              }}
              accessibilityLabel={exchange ? (refresh ? 'Refresh price' : 'Change Pay currency') : undefined}
            >
              <Motion.Text
                key={String(dollars !== undefined)}
                entering={FadeInUp.duration(190).withInitialValues({
                  opacity: 0.35,
                  transform: [{ translateY: 12 }],
                })}
                style={{
                  fontSize: narrow ? 11 : 13,
                  lineHeight: 19,
                  color: exchange ? color.gold : color.dim,
                }}
              >
                {equivalent}
                {exchange && !refresh ? ' ⇄' : ''}
              </Motion.Text>
            </Pressable>
          </View>
          <View style={{ maxWidth: '49%', alignItems: 'flex-end', gap: 4 }}>
            <Motion.View
              style={isPay ? up : down}
              entering={returningSide === side && returnFrom ? travelFrom(returnFrom, 390) : undefined}
            >
              <Pressable
                ref={(node) => {
                  pillNodes.current[side] = node;
                }}
                accessibilityRole="button"
                accessibilityLabel={'Choose ' + (isPay ? 'Pay' : 'Receive') + ' asset, ' + token.symbol}
                disabled={disabledPick}
                onPress={() => {
                  const node = pillNodes.current[side];
                  const show = (bounds?: PillBounds) => {
                    editor.current?.dismiss();
                    onPicker(side, bounds);
                  };
                  if (node?.measureInWindow)
                    node.measureInWindow((x, y, width, height) => show({ x, y, width, height }));
                  else show();
                }}
                style={{
                  minHeight: 42,
                  borderRadius: 30,
                  borderWidth: 1,
                  borderColor: color.border,
                  backgroundColor: '#063343',
                  paddingLeft: 6,
                  paddingRight: narrow ? 6 : 10,
                  flexDirection: 'row',
                  gap: narrow ? 4 : 7,
                  alignItems: 'center',
                }}
              >
                <SwapTokenAvatar token={token} size={28} />
                <Text
                  style={{ flexShrink: 1, fontSize: narrow ? 14 : 16, fontWeight: '600', color: color.text }}
                >
                  {token.symbol}
                </Text>
                {!locked && <MaterialIcons name="expand-more" size={15} color={color.dim} />}
              </Pressable>
            </Motion.View>
            <Text
              accessibilityLabel={maskBalance ? (isPay ? 'Pay balance hidden' : 'Receive balance hidden') : undefined}
              style={{
                fontSize: narrow ? 11 : 12,
                lineHeight: 16,
                color: !hidden && after !== null ? color.text : color.dim,
              }}
            >
              {receiveWait ? 'Balance updating' : maskBalance ? '••••' : projectedBalance || '—'}
            </Text>
          </View>
        </>
      );
    }
    return (
      <View style={[styles.assetCard, isPay && styles.payCard]}>
        <View style={styles.cardTop}>
          <Text style={styles.label}>{isPay ? 'YOU PAY' : 'YOU RECEIVE'}</Text>
          {isPay && payTag ? <Text style={styles.payTag}>{payTag}</Text> : null}
        </View>
        <View style={[styles.midRow]}>
          <Pressable
            onPress={() => onPicker(side)}
            disabled={disabledPick}
            style={[styles.pill, locked && styles.pickerLocked]}
            accessibilityRole="button"
            accessibilityLabel={`Choose ${isPay ? 'Pay' : 'Receive'} asset, ${token.symbol}`}
            accessibilityState={{ disabled: disabledPick }}
          >
            <SwapTokenAvatar token={token} size={28} />
            <Text style={styles.symbol} numberOfLines={1}>
              {token.symbol}
            </Text>
            {!locked ? <MaterialIcons name="expand-more" size={15} color={color.dim} /> : null}
          </Pressable>
          <Animated.View style={[styles.amountColumn, isPay ? payMotion : receiveMotion]}>
            {isPay ? (
              <TextInput
                ref={payInputRef}
                value={amount}
                onChangeText={(next) => onAmount(sanitizeAmountInput(next, token.decimals))}
                editable={!busy}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onFocus={() => onAmountFocus()}
                onBlur={onAmountBlur}
                onSubmitEditing={() => {
                  onAmountBlur();
                  Keyboard.dismiss();
                }}
                placeholder="0"
                placeholderTextColor={color.dim}
                style={[styles.amount, { fontSize }, webNoFocusRing]}
                accessibilityLabel="You pay amount"
              />
            ) : (
              <Text
                selectable
                style={[
                  styles.output,
                  { fontSize },
                  receiveEmpty && styles.outputEmpty,
                  receiveDimmed && !receiveEmpty && styles.dimmed,
                ]}
                numberOfLines={1}
                accessibilityLabel={`You receive ${shown} ${token.symbol}`}
              >
                {shown}
              </Text>
            )}
          </Animated.View>
        </View>
        <View style={[styles.bottomRow]}>
          <View style={styles.balanceGroup}>
            {/* The receive balance past the limit: the line itself says the feed is behind. */}
            {receiveWait === 'waiting' ? (
              <Text
                selectable
                numberOfLines={1}
                style={styles.balanceText}
                accessibilityLabel="Receive balance is still updating"
              >
                {'Balance is still updating. Pull down to refresh.'}
              </Text>
            ) : (
              <>
                {balanceLoading ? (
                  <View accessibilityLabel="Loading balance" style={styles.balanceSkeleton} />
                ) : null}
                {hasBalance ? (
                  <Text
                    selectable
                    numberOfLines={1}
                    style={styles.balanceText}
                    accessibilityLabel={`${isPay ? 'Pay available' : 'Receive balance'} ${available} ${token.symbol}`}
                  >
                    {after !== null && after >= 0n
                      ? `${balanceText} → ≈${formatBalance(after.toString(), token.decimals)} ${token.symbol}`
                      : `${available} ${token.symbol}`}
                  </Text>
                ) : null}
              </>
            )}
            {isPay && canMax && !fixed ? <Text style={styles.balanceText}>{' · '}</Text> : null}
            {isPay && canMax && !fixed ? (
              <Pressable
                disabled={busy}
                onPress={() => onBalancePercent(100)}
                style={styles.maxButton}
                accessibilityRole="button"
                accessibilityLabel={`Use maximum available ${token.symbol} balance`}
                accessibilityState={{ disabled: busy }}
              >
                <Text style={styles.maxText}>Max</Text>
              </Pressable>
            ) : null}
          </View>
          {fiatText ? (
            <Text selectable style={[styles.fiat, !isPay && receiveDimmed && styles.dimmed]}>
              {fiatText.startsWith('<') ? fiatText : `≈ ${fiatText}`}
            </Text>
          ) : null}
        </View>
      </View>
    );
  };

  if (fixed)
    return (
      <WalletAmountForm
        onPairLayout={(e) => {
          const form = e.nativeEvent.layout.width;
          setContainerWidth(form + (windowWidth <= 355 ? 22 : 34));
        }}
        rowStyle={{
          minHeight: rowHeight,
          gap: 12,
          paddingVertical: height <= 760 ? 5 : 9,
          ...(width <= 355 && { paddingHorizontal: 10 }),
        }}
        first={renderCard('input', inputToken, inputUsd, inputBalance, inputLocked)}
        second={renderCard('output', outputToken, outputUsd, outputBalance, outputLocked)}
        divider={
          <Pressable
            disabled={busy || !canReverse || drag}
            onPress={onReverse}
            accessibilityRole="button"
            accessibilityLabel="Reverse pair"
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              borderWidth: 4,
              borderColor: color.navy,
              backgroundColor: '#0A4A60',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Motion.View style={spin}>
              <MaterialIcons name="swap-vert" size={22} color={color.gold} />
            </Motion.View>
          </Pressable>
        }
        sizing={
          <StretchSlider
            integrated
            maskValue={hidden && !requested}
            min={0}
            max={100}
            step={1}
            value={sizePercent}
            disabled={disabled}
            swapSizing={validSizing}
            formatLabel={() => sizeLabel}
            shortcuts={[25, 50, 75, 100].map((value) => ({
              label: value === 100 ? 'Max' : value + '%',
              value,
            }))}
            onStart={() => {
              if (!validSizing(false)) return;
              active.current = {
                token, controller: sizing?.begin(), choice: requested, replaceOnKey: replaceOnKey.current,
              };
              nextGesture((n) => n + 1);
              onSizing?.(true);
            }}
            onChange={(percent) => {
              const run = active.current;
              if (!validSizing(!!run) || !Number.isInteger(percent) || percent < 0 || percent > 100) return;
              replaceOnKey.current = false;
              if (run?.controller) run.preview = run.controller.preview(percent);
              else onBalancePercent(percent);
              if (hidden) setChoice({ scope, percent });
            }}
            onEnd={() => {
              if (!validSizing(true)) return;
              const preview = active.current?.preview;
              if (preview !== undefined) setSettled([inputToken.address, outputToken.address, preview].join('|'));
              finishSizing();
            }}
            onCancel={() => {
              const run = active.current;
              if (!run || !validSizing(true)) return;
              replaceOnKey.current = run.replaceOnKey;
              setChoice(run.choice);
              if (!run.controller) onAmount(run.token.amount);
              else if (run.preview !== undefined) run.controller.restore();
              finishSizing();
            }}
          />
        }
        facts={children}
        editing={amountFocused}
        disabled={busy || frozen}
        onKey={(key) => {
          if (busy || frozen || current.current !== session) return;
          if (!replaceOnKey.current) return editor.current?.pressKey(key);
          replaceOnKey.current = false;
          setSettled('');
          setChoice(null);
          onAmount(key === 'backspace' ? '' : key === 'decimal' ? (inputToken.decimals ? '0.' : '') : key);
        }}
        primary={footer ? () => footer : undefined}
      />
    );
  return (
    <View style={[styles.stack]}>
      {renderCard('input', inputToken, inputUsd, inputBalance, inputLocked)}
      <View style={styles.seam}>
        <Pressable
          disabled={busy || !canReverse}
          onPress={onReverse}
          style={[styles.flip, (!canReverse || busy) && styles.reverseDisabled]}
          accessibilityRole="button"
          accessibilityLabel="Reverse pair"
          accessibilityHint="Reverses the selected swap pair"
          accessibilityState={{ disabled: busy || !canReverse }}
        >
          <MaterialIcons name="swap-vert" size={16} color={color.gold} />
        </Pressable>
      </View>
      {renderCard('output', outputToken, outputUsd, outputBalance, outputLocked)}
      <View style={styles.below}>
        {children}
        {footer}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // One dark panel holds both cards, the facts row and the slider (mock "Swap (default)").
  stack: { backgroundColor: color.navy, borderRadius: color.composerRadius, padding: PANEL_PADDING, gap: 0 },
  assetCard: {
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  payCard: { marginBottom: 8 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 16 },
  label: {
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.6,
    color: color.dim,
  },
  payTag: {
    color: color.gold,
    fontSize: 10,
    lineHeight: 14,
    borderWidth: 1,
    borderColor: '#FFD16666',
    borderRadius: 4,
    paddingHorizontal: 4,
  },
  midRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pill: {
    height: 40,
    maxWidth: '56%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.navy,
  },
  pickerLocked: { opacity: 0.82 },
  avatar: { backgroundColor: color.card },
  avatarFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: color.border,
  },
  avatarLetter: { color: color.gold, fontSize: 14, fontWeight: '700' },
  symbol: { flexShrink: 1, color: color.text, fontSize: 15, fontWeight: '600' },
  amountColumn: { flex: 1, minWidth: 0, alignItems: 'flex-end' },
  amount: {
    minHeight: 44,
    width: '100%',
    color: color.text,
    fontWeight: '600',
    textAlign: 'right',
    padding: 0,
    fontFamily: 'monospace',
    // Web draws a white focus box around the field; the mock shows only the caret.
    outlineWidth: 0,
  },
  output: {
    minHeight: 40,
    width: '100%',
    color: color.text,
    fontWeight: '600',
    textAlign: 'right',
    fontFamily: 'monospace',
  },
  outputEmpty: { color: color.dim },
  dimmed: { opacity: 0.5 },
  bottomRow: {
    minHeight: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  balanceGroup: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  balanceSkeleton: { width: 72, height: 10, borderRadius: 3, backgroundColor: color.border },
  balanceText: {
    flexShrink: 1,
    color: color.dim,
    fontSize: 11,
    fontFamily: 'monospace',
    fontVariant: ['tabular-nums'],
  },
  maxButton: { minHeight: 24, justifyContent: 'center', paddingHorizontal: 2 },
  maxText: { color: color.gold, fontSize: 11, fontWeight: '600', fontFamily: 'monospace' },
  fiat: { color: color.dim, fontSize: 11, fontFamily: 'monospace', fontVariant: ['tabular-nums'] },
  seam: {
    height: 34,
    marginTop: -21,
    marginBottom: -13,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  flip: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: color.gold,
    backgroundColor: color.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reverseDisabled: { opacity: 0.6 },
  below: { marginTop: 8 },
});
