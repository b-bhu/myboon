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
import { useState, useRef, useEffect } from 'react';
import { useWindowDimensions } from 'react-native';
import { AmountInput, AmountKeypad, type AmountInputHandle } from '@/components/ui/AmountInput';
import Motion, {
  Easing,
  FadeInRight,
  FadeIn,
  useSharedValue,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';

import StretchSlider from '@/components/ui/StretchSlider';
import { parseUiAmountToAtomic, sanitizeAmountInput } from '@/features/swap/swap.math';
import { amountFontSize, formatBalance } from '@/features/swap/swap.display';
import { formatUsd } from '@/features/swap/swap.format';
import { useSwapValueAnimation } from '@/features/swap/swap.motion';
import { swapTheme as color } from '@/features/swap/swap.theme';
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

export function SwapTokenAvatar({ token, size = 25 }: { token: SwapToken; size?: number }) {
  const avatarStyle = { width: size, height: size, borderRadius: size / 2 };
  return token.logoURI ? (
    <Image source={token.logoURI} style={[styles.avatar, avatarStyle]} contentFit="cover" />
  ) : (
    <View style={[styles.avatar, styles.avatarFallback, avatarStyle]}>
      <Text style={[styles.avatarLetter, { fontSize: Math.max(8, size * 0.55) }]}>{token.symbol.slice(0, 1)}</Text>
    </View>
  );
}

/** Controlled presentation: order preparation, signing and submission belong to the controller. */
export function AssetSwap({
  returningSide,
  dollars,
  onCurrency,
  onSizing,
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
  returningSide?: SwapSide;
  dollars?: string;
  onCurrency?: () => void;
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
  onAmount: (amount: string) => void;
  onAmountFocus: () => void;
  onAmountBlur: () => void;
  onPicker: (side: SwapSide) => void;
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
  const editor = useRef<AmountInputHandle>(null);
  const before = useRef('');
  const rotation = useSharedValue(0);
  const offset = useSharedValue(0);
  const up = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));
  const down = useAnimatedStyle(() => ({ transform: [{ translateY: -offset.value }] }));
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: rotation.value + 'deg' }] }));
  const previous = useRef([inputToken.address, outputToken.address]);
  const rowHeight = amountFocused && height <= 610 ? 74 : height <= 760 ? 80 : 93;
  useEffect(() => {
    const [pay, receive] = previous.current;
    if (fixed && pay === outputToken.address && receive === inputToken.address) {
      rotation.value = withTiming(rotation.value + 180, { duration: 380 });
      offset.value = rowHeight;
      offset.value = withTiming(0, { duration: 370 });
    }
    previous.current = [inputToken.address, outputToken.address];
  }, [inputToken.address, outputToken.address, fixed, rowHeight, rotation, offset]);

  const [settled, setSettled] = useState('');
  const [drag, setDrag] = useState(false);
  const draft = [inputToken.address, outputToken.address, amount].join('|');
  useEffect(() => {
    if (!fixed || drag) return;
    const timer = setTimeout(() => setSettled(draft), 360);
    return () => clearTimeout(timer);
  }, [draft, fixed, drag]);
  let sizeLabel = '0%';
  let sizePercent = 0;
  try {
    const available =
      eligibleBalanceAtomic && /^\d+$/.test(eligibleBalanceAtomic) ? BigInt(eligibleBalanceAtomic) : 0n;
    const entered = BigInt(parseUiAmountToAtomic(amount || '0', inputToken.decimals));
    if (available > 0n) {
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
      (settled === draft || settled === 'slider') &&
      projected &&
      (isPay ? projected.pay : projected.receive);
    const after =
      delta && known && hasBalance && !receiveWait && /^\d+$/.test(balance ?? '0') && /^\d+$/.test(delta)
        ? BigInt(balance ?? '0') + (isPay ? -1n : 1n) * BigInt(delta)
        : null;
    const balanceLoading = connected && balance === undefined && (!balancesResolved || receiveWait === 'polling');
    const canMax = hasBalance && balance !== undefined && /^\d+$/.test(balance) && BigInt(balance) > 0n;
    const fiatText = formatUsd(isPay ? (amount === '' ? null : usd) : receiveEmpty ? null : usd);
    const disabledPick = busy || locked;
    if (fixed) {
      const short = height <= 760;
      const narrow = width <= 355;
      const value = isPay ? (dollars ?? amount) : receiveEmpty ? '0.00' : receiveShown;
      const size = value.length > 9 ? 17 : short ? 22 : Math.max(23, Math.min(29, 0.07 * width));
      const projectedBalance =
        after !== null && after >= 0n ? '≈' + formatBalance(after.toString(), token.decimals) : balanceText;
      const equivalent = isPay && dollars !== undefined ? (amount || '0') + ' SOL' : fiatText || '—';
      return (
        <View
          style={{
            minHeight: rowHeight,
            paddingHorizontal: narrow ? 10 : short ? 12 : 15,
            paddingVertical: short ? 5 : 9,
            flexDirection: 'row',
            gap: 12,
            alignItems: 'center',
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 12, color: color.dim, includeFontPadding: false }}>
              {isPay ? (dollars !== undefined ? 'Pay · USD' : 'Pay') : 'Receive'} {isPay ? payTag : null}
            </Text>
            {isPay ? (
              <AmountInput
                ref={editor}
                inputRef={payInputRef}
                inlineSize={size}
                value={value}
                precision={dollars === undefined ? token.decimals : 2}
                customKeypad
                disabled={busy}
                accessibilityLabel={'You pay amount in ' + (dollars === undefined ? token.symbol : 'USD')}
                onChangeText={(next) => {
                  setSettled('');
                  onAmount(next);
                }}
                onFocus={() => {
                  setAmountFocused(true);
                  onAmountFocus();
                }}
                onBlur={() => {
                  setAmountFocused(false);
                  onAmountBlur();
                }}
                onDismiss={() => {
                  setAmountFocused(false);
                  onAmountBlur();
                }}
              />
            ) : (
              <Text
                accessibilityLabel={'You receive ' + (receiveDimmed ? '0.00' : value) + ' ' + token.symbol}
                style={{
                  fontSize: size,
                  color: receiveEmpty || receiveDimmed ? color.dim : color.positive,
                  fontWeight: '600',
                  fontVariant: ['tabular-nums'],
                  includeFontPadding: false,
                }}
              >
                {receiveDimmed ? '0.00' : value}
              </Text>
            )}
            <Pressable
              disabled={!isPay || !onCurrency || busy}
              onPress={onCurrency}
              accessibilityLabel={isPay && onCurrency ? 'Change Pay currency' : undefined}
            >
              <Motion.Text
                key={String(dollars !== undefined)}
                entering={FadeIn.duration(190)}
                style={{ fontSize: 13, lineHeight: 19, color: isPay && onCurrency ? color.gold : color.dim }}
              >
                {equivalent}
              </Motion.Text>
            </Pressable>
          </View>
          <Motion.View
            entering={
              returningSide === side
                ? FadeInRight.duration(390)
                    .easing(Easing.bezier(0.26, 0.56, 0.26, 1))
                    .withInitialValues({ opacity: 1, transform: [{ translateX: -width * 0.54 }] })
                : undefined
            }
            style={[isPay ? up : down, { maxWidth: '49%', alignItems: 'flex-end', gap: 4 }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Choose ' + (isPay ? 'Pay' : 'Receive') + ' asset, ' + token.symbol}
              disabled={disabledPick}
              onPress={() => {
                editor.current?.dismiss();
                onPicker(side);
              }}
              style={{
                minHeight: 42,
                borderRadius: 30,
                borderWidth: 1,
                borderColor: color.border,
                backgroundColor: '#063343',
                paddingHorizontal: 10,
                flexDirection: 'row',
                gap: 7,
                alignItems: 'center',
              }}
            >
              <SwapTokenAvatar token={token} size={28} />
              <Text style={{ flexShrink: 1, fontSize: narrow ? 14 : 16, fontWeight: '600', color: color.text }}>
                {token.symbol}
              </Text>
              {!locked && <MaterialIcons name="expand-more" size={18} color={color.dim} />}
            </Pressable>
            <Text style={{ fontSize: narrow ? 11 : 12, lineHeight: 16, color: color.dim }}>
              {receiveWait ? 'Balance updating' : projectedBalance ? projectedBalance + ' ' + token.symbol : '—'}
            </Text>
          </Motion.View>
        </View>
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
            {!locked ? <MaterialIcons name="expand-more" size={18} color={color.dim} /> : null}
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
                onFocus={onAmountFocus}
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
                    accessibilityLabel={`${isPay ? 'Pay' : 'Receive'} balance ${balanceText} ${token.symbol}`}
                  >
                    {after !== null && after >= 0n
                      ? `${balanceText} → ≈${formatBalance(after.toString(), token.decimals)} ${token.symbol}`
                      : `${balanceText} ${token.symbol}`}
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
      <>
        <View
          onLayout={(e) => {
            const form = e.nativeEvent.layout.width;
            setContainerWidth(form + (windowWidth <= 355 ? 22 : 34));
          }}
          style={{ backgroundColor: color.navy, borderRadius: 17 }}
        >
          {renderCard('input', inputToken, inputUsd, inputBalance, inputLocked)}
          {renderCard('output', outputToken, outputUsd, outputBalance, outputLocked)}
          <View
            pointerEvents="box-none"
            style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}
          >
            <View style={{ height: 1, backgroundColor: color.border, width: '92%' }} />
            <Pressable
              disabled={busy || !canReverse}
              onPress={onReverse}
              accessibilityRole="button"
              accessibilityLabel="Reverse pair"
              style={{
                position: 'absolute',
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
          </View>
        </View>
        <View style={{ marginTop: height <= 760 ? 3 : 5 }}>
          <StretchSlider
            integrated
            min={0}
            max={100}
            step={1}
            value={sizePercent}
            disabled={busy || !balancesResolved || !eligibleBalanceAtomic || eligibleBalanceAtomic === '0'}
            formatLabel={() => sizeLabel}
            shortcuts={[25, 50, 75, 100].map((value) => ({ label: value === 100 ? 'Max' : value + '%', value }))}
            onStart={() => {
              before.current = amount;
              setDrag(true);
              onSizing?.(true);
            }}
            onChange={onBalancePercent}
            onEnd={() => {
              setSettled('slider');
              setDrag(false);
              onSizing?.(false);
            }}
            onCancel={() => {
              setDrag(false);
              onSizing?.(false);
              onAmount(before.current);
            }}
          />
        </View>
        {children}
        {amountFocused && (
          <AmountKeypad walletHeight={height} disabled={busy} onKey={(key) => editor.current?.pressKey(key)} />
        )}
        {footer}
      </>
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
  midRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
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
