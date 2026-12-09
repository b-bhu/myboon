/**
 * The Pools screen's "Top fees · 24h" carousel (#1094), drawn from the
 * mock's `.car` block (docs/design/meteora.mock.html, commit acc49182):
 * a 24px title line — the title, the small hint "fees · fee/TVL" and the
 * page bars — then 72px cards, 168px wide, an 8px gap and a peek of the
 * third; 104px in all, scrolling away with the list (not sticky).
 *
 * The mechanics copy the Feed carousel (features/feed/StoryCarousel.tsx /
 * its TodayCarousel): fixed-width cards, snapToInterval on a card+gap
 * stride with a "fast" deceleration, page bars driven by the scroll offset
 * and the active one in the app's blue (selection). The Feed component
 * itself is untouched — must preserve.
 *
 * A card is two lines: the pair and the fee tier, then the 24h fees and the
 * fee/TVL, with the small orange hint dot (#pools-list `.yd`, the hint
 * colour) on a pool the wallet has money in. The 24h numbers never follow
 * the window dropdown (#1091). Loading shows skeleton cards on the same
 * grid (the third as a peek, #pools-loading); a tap opens that pool's
 * detail, exactly like a pool-row tap.
 *
 * Presentational: it renders `pools`/`loading` and calls `onPoolPress`.
 * The fetch and the hide rules live on the screen (meteora.carousel);
 * `meteoraCarouselPools` has already picked and sorted the five.
 */

import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { formatFee, formatUsdAccessible, formatUsdCompact } from '@/lib/format';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import {
  METEORA_CAROUSEL_HINT,
  METEORA_CAROUSEL_TITLE,
  meteoraCarouselPageIndex,
} from '@/features/meteora/meteora.carousel';

import type { MeteoraPoolSummary } from '@myboon/shared/meteora';

/** The mock's `.trk`: 168px cards, 8px gap, a 12px lead-in; a card is 72px tall. */
const CARD_WIDTH = 168;
const CARD_GAP = 8;
const STRIDE = CARD_WIDTH + CARD_GAP;
const SKELETON_CARDS = Array.from({ length: 3 }, (_, index) => index);

export interface MeteoraTopFeesCarouselProps {
  /** The top five pools by 24h fees (meteoraCarouselPools), highest first. */
  pools: readonly MeteoraPoolSummary[];
  /** Pool addresses the connected wallet has an open position in (the dot). */
  positionPools: ReadonlySet<string>;
  /** While the carousel's five-pool read is in flight: skeleton cards. */
  loading: boolean;
  /** Opens that pool's detail — the same route push a pool-row tap does. */
  onPoolPress: (pool: MeteoraPoolSummary) => void;
}

export function MeteoraTopFeesCarousel({
  pools,
  positionPools,
  loading,
  onPoolPress,
}: MeteoraTopFeesCarouselProps) {
  const [page, setPage] = useState(0);
  // The active bar follows the swipes only and never runs past the pools;
  // a pools change that shrinks the track clamps it until the next swipe.
  const activePage = Math.min(page, Math.max(0, pools.length - 1));
  const track = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setPage(meteoraCarouselPageIndex(event.nativeEvent.contentOffset.x, STRIDE, pools.length));
  };

  // Nothing to show once loaded with zero matching pools; the space goes
  // back to the table, consistent with the hide rules' spirit.
  if (!loading && pools.length === 0) return null;

  return (
    <View style={styles.block}>
      <View style={styles.titleRow}>
        <Text style={styles.title} numberOfLines={1}>
          {METEORA_CAROUSEL_TITLE}
        </Text>
        <Text style={styles.hint} numberOfLines={1}>
          {METEORA_CAROUSEL_HINT}
        </Text>
        <View style={styles.titleSpacer} />
        {pools.length > 0 ? (
          <View
            style={styles.pbars}
            accessibilityLabel={`Pool ${activePage + 1} of ${pools.length}`}
          >
            {pools.map((pool, index) => (
              <View
                key={pool.address}
                style={[styles.pbar, index === activePage && styles.pbarOn]}
              />
            ))}
          </View>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.track}>
          {SKELETON_CARDS.map((item) => (
            <View key={item} style={styles.card}>
              <View style={styles.skeletonL1} />
              <View style={styles.skeletonL2} />
            </View>
          ))}
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={STRIDE}
          scrollEventThrottle={16}
          onScroll={track}
          onMomentumScrollEnd={track}
          style={styles.track}
          contentContainerStyle={styles.trackContent}
        >
          {pools.map((pool) => (
            <Pressable
              key={pool.address}
              onPress={() => onPoolPress(pool)}
              accessibilityRole="button"
              accessibilityLabel={cardLabel(pool)}
              style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
            >
              <View style={styles.l1}>
                <Text style={styles.pair} numberOfLines={1}>
                  {pool.pair}
                </Text>
                <Text style={styles.tier} numberOfLines={1}>
                  {formatFee(pool.baseFeePct)}
                </Text>
                {positionPools.has(pool.address) ? (
                  // You have money here (the hint colour, mock `.yd`).
                  <View style={styles.dot} />
                ) : null}
              </View>
              <View style={styles.l2}>
                <Text style={styles.fees} numberOfLines={1}>
                  {formatUsdCompact(pool.windows['24h'].fees)}
                </Text>
                <Text style={styles.feeTvl} numberOfLines={1}>
                  {formatFee(pool.windows['24h'].feeTvl)}
                </Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** The card's spoken copy, the row label's wording for the 24h window. */
function cardLabel(pool: MeteoraPoolSummary): string {
  const feeTvl = pool.windows['24h'].feeTvl;
  return [
    `Open ${pool.pair} Meteora pool.`,
    `${formatFee(pool.baseFeePct)} tier.`,
    `${formatUsdAccessible(pool.fees24hUsd)} fees in the last 24 hours.`,
    feeTvl === null
      ? null
      : `${formatFee(feeTvl)} of liquidity earned in fees in the last 24 hours.`,
  ].filter((part): part is string => part !== null).join(' ');
}

const styles = StyleSheet.create({
  // The whole block is 104px: a 24px title line, 72px cards, 8px below.
  block: {
    paddingBottom: 8,
  },
  titleRow: {
    height: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  title: {
    color: METEORA_COLORS.text,
    fontSize: 12,
    fontWeight: '600',
  },
  hint: {
    color: METEORA_COLORS.textFaint,
    fontFamily: 'monospace',
    fontSize: 11,
  },
  titleSpacer: {
    flex: 1,
  },
  pbars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  pbar: {
    width: 8,
    height: 3,
    backgroundColor: METEORA_COLORS.border,
  },
  // The active bar is the selection blue — mock `.pbars i.on` (var(--sel)).
  pbarOn: {
    width: 16,
    backgroundColor: METEORA_COLORS.primary,
  },
  track: {
    height: 72,
    marginTop: 0,
  },
  trackContent: {
    gap: CARD_GAP,
    paddingLeft: 12,
    paddingRight: 12,
  },
  card: {
    width: CARD_WIDTH,
    height: 72,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceRaised,
    paddingHorizontal: 12,
    paddingTop: 12,
  },
  cardPressed: {
    opacity: 0.72,
  },
  l1: {
    height: 20,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  pair: {
    color: METEORA_COLORS.text,
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  tier: {
    color: METEORA_COLORS.textFaint,
    fontFamily: 'monospace',
    fontSize: 11,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: METEORA_COLORS.hint,
  },
  l2: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 4,
  },
  fees: {
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 18,
    fontWeight: '700',
  },
  feeTvl: {
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 12,
  },
  // Skeleton cards (#pools-loading): the card chrome with placeholder
  // lines — the `.sk` bars on the same grid, the third as a peek.
  skeletonL1: {
    height: 14,
    width: '60%',
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.surfaceLift,
    marginBottom: 10,
  },
  skeletonL2: {
    height: 18,
    width: '80%',
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
});
