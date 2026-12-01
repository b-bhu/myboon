/**
 * The market screen's "Your position here" strip (issue #866).
 *
 * A bordered card below the outcome buttons: the position's outcome with its
 * shares and average line on the left, the current value with its P&L line
 * on the right, and an "Open in Wallet ›" link that goes to Home with the
 * `openApp` param. The strip displays a position and leads to the Wallet to
 * act; the opening and closing of trades stay on the market screen (D53), so
 * it has no trade button.
 *
 * While the positions load for the first time it shows a skeleton bar, not a
 * zero; the screen draws the strip only when the Polymarket wallet is
 * connected and it keeps it hidden when the positions request fails.
 */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { marketStripData, type MarketStripData } from '@/features/polymarket/market-strip';
import type { PortfolioPosition } from '@/features/polymarket/polymarket.api';
import { semantic, tokens } from '@/theme';

const PNL_TONE_COLOR = {
  gain: tokens.colors.viridian,
  loss: tokens.colors.vermillion,
  neutral: semantic.text.dim,
} as const;

export function MarketPositionStrip({
  position,
  loading,
  onOpenInWallet,
}: {
  /** The position the strip shows — the screen's largest one by current value. */
  position: PortfolioPosition | null;
  /** First positions load: a skeleton bar instead of the rows. */
  loading: boolean;
  /** The link to Home with `openApp=polymarket`; the screen owns the route. */
  onOpenInWallet: () => void;
}) {
  const data: MarketStripData | null = position ? marketStripData(position) : null;

  if (loading && !data) {
    return (
      <View style={styles.strip} testID="market-position-strip-skeleton">
        <View style={styles.skeletonBar} />
      </View>
    );
  }
  if (!data) return null;

  return (
    <View style={styles.strip}>
      <Text style={styles.title} accessibilityRole="header">
        Your position here
      </Text>
      <View style={styles.row}>
        <View style={styles.column}>
          <Text style={styles.name}>{data.outcome}</Text>
          <Text style={styles.sub}>{data.sharesLine}</Text>
        </View>
        <View style={styles.column}>
          <Text style={styles.value}>{data.valueText}</Text>
          <Text style={[styles.sub, styles.pnl, { color: PNL_TONE_COLOR[data.pnlTone] }]}>
            {data.pnlText}
          </Text>
        </View>
      </View>
      <Pressable
        style={styles.link}
        accessibilityRole="link"
        accessibilityLabel="Open in Wallet"
        accessibilityHint="Opens the Wallet's Polymarket positions"
        onPress={onOpenInWallet}
      >
        <Text style={styles.linkText}>Open in Wallet ›</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    borderWidth: 1,
    borderColor: semantic.border.muted,
    borderRadius: 8,
    backgroundColor: semantic.background.surface,
    padding: 12,
    gap: 12,
  },
  skeletonBar: {
    height: 14,
    borderRadius: 7,
    backgroundColor: tokens.colors.lift,
  },
  title: {
    fontFamily: 'monospace',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    color: semantic.text.dim,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  column: {
    alignItems: 'flex-start',
  },
  name: {
    fontSize: 15,
    fontWeight: '600',
    color: semantic.text.primary,
  },
  sub: {
    fontFamily: 'monospace',
    fontSize: 12,
    color: semantic.text.dim,
    marginTop: 4,
  },
  value: {
    fontFamily: 'monospace',
    fontSize: 15,
    fontWeight: '600',
    color: semantic.text.primary,
  },
  pnl: {
    marginTop: 4,
  },
  link: {
    alignSelf: 'flex-start',
  },
  linkText: {
    color: tokens.colors.accent,
    fontWeight: '600',
    fontSize: 12,
  },
});
