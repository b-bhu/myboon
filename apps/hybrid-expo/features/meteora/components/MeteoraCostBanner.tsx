/**
 * The one cost banner of the Create position sheet (#1149), in the place of
 * the per-row cost list and the red messages. Four states:
 * - loading:  "Calculating cost..." (the set-aside is not known yet)
 * - error:    "Cost unavailable. Tap to retry." (tap retries the estimate)
 * - ready:    "Needs about {A} {NATIVE}, {B} comes back" + the wallet line
 * - shortfall: "You need {n} more {NATIVE}" + the reason; no button (the
 *              mock's Swap action is not part of this unit, #1149).
 *
 * A is today's "Total native required" row (the transaction's set-aside,
 * `nativeReserve`); B is the sum of the cost rows marked refundable. The
 * per-row list itself lives on in the review sheet, unchanged.
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  decimalToAtomic,
  isPositiveDecimal,
  type MeteoraPreviewCost,
} from '@/features/meteora/meteora.form';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';

export type MeteoraCostBannerState = 'loading' | 'error' | 'ready' | 'shortfall';

export interface MeteoraCostBannerShortfall {
  /** The native top-up the banner asks for, e.g. "0.019". */
  amount: string;
  /** The typed or worked-out native amount, or null when only the set-aside is short. */
  typedAmount: string | null;
  /** The set-aside ("{A}"), e.g. "0.044". */
  reserve: string;
  /** The wallet's native balance at check time. */
  balance: string;
}

export interface MeteoraCostBannerProps {
  state: MeteoraCostBannerState;
  /** The native token's display symbol ("SOL"); the reserve is always native. */
  nativeSymbol: string;
  /** The pool's non-native token symbol, shown on the ready wallet line. */
  quoteSymbol: string;
  /** The "Total native required" set-aside (A). */
  nativeReserve: string | null;
  /** The cost rows of the strongest available estimate. */
  costs: readonly MeteoraPreviewCost[];
  walletNative: string | null;
  walletQuote: string | null;
  shortfall?: MeteoraCostBannerShortfall;
  onRetry?: () => void;
}

/** Strip the native symbol off a cost value ("0.0419 SOL") for summing. */
export function meteoraNativeCostValue(value: string, nativeSymbol: string): string | null {
  const suffix = ` ${nativeSymbol}`;
  if (!value.endsWith(suffix)) return null;
  const amount = value.slice(0, -suffix.length).trim();
  return isPositiveDecimal(amount) ? amount : null;
}

/** B: the sum of the rows marked refundable, at the native token precision. */
export function meteoraRefundableNativeSum(
  costs: readonly MeteoraPreviewCost[],
  nativeSymbol: string,
): string {
  const decimals = 9;
  let sum = 0n;
  let parsed = false;
  for (const cost of costs) {
    if (!cost.refundable) continue;
    const amount = meteoraNativeCostValue(cost.value, nativeSymbol);
    if (!amount) continue;
    try {
      sum += BigInt(decimalToAtomic(amount, decimals));
      parsed = true;
    } catch {
      // Unreadable row values cannot contribute to "comes back".
    }
  }
  if (!parsed) return '0';
  const padded = sum.toString().padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

export function MeteoraCostBanner({
  state,
  nativeSymbol,
  quoteSymbol,
  nativeReserve,
  costs,
  walletNative,
  walletQuote,
  shortfall,
  onRetry,
}: MeteoraCostBannerProps) {
  if (state === 'loading') {
    return (
      <View style={styles.banner} testID="meteora-cost-banner">
        <Text style={styles.headline}>Calculating cost...</Text>
      </View>
    );
  }
  if (state === 'error') {
    return (
      <Pressable
        style={styles.banner}
        testID="meteora-cost-banner"
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel="Retry native cost estimate"
      >
        <Text style={styles.headline}>Cost unavailable. Tap to retry.</Text>
      </Pressable>
    );
  }
  if (state === 'shortfall' && shortfall) {
    return (
      <View style={styles.banner} testID="meteora-cost-banner">
        <Text style={styles.headline}>You need {shortfall.amount} more {nativeSymbol}</Text>
        <Text style={styles.detail}>
          {shortfall.typedAmount
            ? `${shortfall.typedAmount} for the amount and ${shortfall.reserve} set aside; your wallet has ${shortfall.balance}`
            : `This sets aside ${shortfall.reserve}, your wallet has ${shortfall.balance}`}
        </Text>
      </View>
    );
  }
  if (!nativeReserve) return null;
  return (
    <View style={styles.banner} testID="meteora-cost-banner">
      <Text style={styles.headline}>
        Needs about {nativeReserve} {nativeSymbol}, {meteoraRefundableNativeSum(costs, nativeSymbol)} comes back
      </Text>
      <Text style={styles.detail}>
        Your wallet: {walletNative ?? '…'} {nativeSymbol} · {walletQuote ?? '…'} {quoteSymbol}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderWidth: 1,
    borderRadius: 8,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceRaised,
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 1,
  },
  headline: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  detail: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 16,
  },
});
