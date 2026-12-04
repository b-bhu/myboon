import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import type { ReactNode, RefObject } from 'react';
import { Animated, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type TextStyle } from 'react-native';
import { sanitizeAmountInput } from '@/features/swap/swap.math';
import { amountFontSize, formatBalance } from '@/features/swap/swap.display';
import { useSwapValueAnimation } from '@/features/swap/swap.motion';
import { swapTheme as color } from '@/features/swap/swap.theme';
import type { SwapSide, SwapToken } from '@/features/swap/swap.types';

// Chrome draws its own focus ring for `outline-style: auto` whatever the width;
// the mock shows only the caret. React Native's types have no 'none' value.
const webNoFocusRing = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null;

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

function fiat(value: number | null) {
  return value === null || !Number.isFinite(value)
    ? null
    : value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** Controlled presentation: order preparation, signing and submission belong to the controller. */
export function AssetSwap({
  inputToken,
  outputToken,
  amount,
  outputAmount,
  inputUsd,
  outputUsd,
  inputBalance,
  outputBalance,
  busy,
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
}: {
  inputToken: SwapToken;
  outputToken: SwapToken;
  amount: string;
  outputAmount: string;
  inputUsd: number | null;
  outputUsd: number | null;
  inputBalance?: string;
  outputBalance?: string;
  busy: boolean;
  onAmount: (amount: string) => void;
  onAmountFocus: () => void;
  onAmountBlur: () => void;
  onPicker: (side: SwapSide) => void;
  onReverse: () => void;
  onBalancePercent: (percent: number) => void;
  payInputRef: RefObject<TextInput | null>;
  inputLocked?: boolean;
  outputLocked?: boolean;
  canReverse?: boolean;
  /** Small tag after the pay label, e.g. "From Spot" (wallet.html .pf2). */
  payTag?: string;
  children?: ReactNode;
}) {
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
    const balanceText = balance === undefined ? '' : formatBalance(balance, token.decimals);
    const hasBalance = balanceText !== '' && balanceText !== '—';
    const fiatText = isPay ? (amount === '' ? null : fiat(usd)) : receiveEmpty ? null : fiat(usd);
    const disabledPick = busy || locked;
    return (
      <View style={[styles.assetCard, isPay && styles.payCard]}>
        <View style={styles.cardTop}>
          <Text style={styles.label}>{isPay ? 'YOU PAY' : 'YOU RECEIVE'}</Text>
          {isPay && payTag ? <Text style={styles.payTag}>{payTag}</Text> : null}
        </View>
        <View style={styles.midRow}>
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
                onSubmitEditing={() => { onAmountBlur(); Keyboard.dismiss(); }}
                placeholder="0"
                placeholderTextColor={color.dim}
                style={[styles.amount, { fontSize }, webNoFocusRing]}
                accessibilityLabel="You pay amount"
              />
            ) : (
              <Text
                selectable
                style={[styles.output, { fontSize }, receiveEmpty && styles.outputEmpty]}
                numberOfLines={1}
                accessibilityLabel={`You receive ${shown} ${token.symbol}`}
              >
                {shown}
              </Text>
            )}
          </Animated.View>
        </View>
        <View style={styles.bottomRow}>
          <View style={styles.balanceGroup}>
            {hasBalance ? (
              <Text
                selectable
                numberOfLines={1}
                style={styles.balanceText}
                accessibilityLabel={`${isPay ? 'Pay' : 'Receive'} balance ${balanceText} ${token.symbol}`}
              >
                {`${balanceText} ${token.symbol}`}
              </Text>
            ) : null}
            {isPay && hasBalance ? <Text style={styles.balanceText}>{' · '}</Text> : null}
            {isPay ? (
              <Pressable
                disabled={busy || balance === undefined}
                onPress={() => onBalancePercent(100)}
                style={styles.maxButton}
                accessibilityRole="button"
                accessibilityLabel={`Use maximum available ${token.symbol} balance`}
                accessibilityState={{ disabled: busy || balance === undefined }}
              >
                <Text style={styles.maxText}>Max</Text>
              </Pressable>
            ) : null}
          </View>
          {fiatText ? <Text selectable style={styles.fiat}>{`≈ ${fiatText}`}</Text> : null}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.stack}>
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
      {children ? <View style={styles.below}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // One dark panel holds both cards, the facts row, the failure line and the slider (mock "Swap (default)").
  stack: { backgroundColor: color.navy, borderRadius: color.composerRadius, padding: 12, gap: 0 },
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
  bottomRow: { minHeight: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  balanceGroup: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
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
