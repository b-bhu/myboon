import { MarketCredit } from '@/components/MarketCredit';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { fetchStoryMarketCandles } from '../stories.api';
import { closedWindow } from '../story-chart-cache';
import { storyRanges } from '../story-markers';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { storyAge, storyCountLabel, storyHref } from '../feed-stories';
import {
  formatTileMove,
  mosaicLayout,
  mosaicPages,
  pageSparkSymbols,
  PAGE_SLOTS,
  shownMarket,
  tileShowsArrow,
  type MosaicPlacement,
  type MosaicTileKind,
  type RankedBand,
  type TileMove,
} from '../feed-mosaic';
import { useReducedMotion } from '../use-reduced-motion';
import type { StoryMarket } from '@myboon/shared/stories';
import type { StorySummary } from '../feed.types';

interface TopicMosaicProps {
  stories: StorySummary[];
  band?: RankedBand;
  now: Date;
  active?: boolean;
  revision?: number;
  onOpen?: (story: StorySummary) => void;
  restore?: { key: string; position: (offset: number) => void };
}

export function TopicMosaic({ stories, band, now, active = true, revision = 0, onOpen, restore }: TopicMosaicProps) {
  const router = useRouter();
  const grid = useRef<View>(null);
  const tile = useRef<View>(null);
  const reduced = useReducedMotion();
  const pages = band ? [band] : mosaicPages(stories, true);
  // A refreshed list can carry a newer quote for the same primary symbol.
  // Never let an older response (including an empty one) mask the new read.
  const sparkKey = pageSparkSymbols(pages, 0).join('|');
  const version = revision + ':' + Math.floor(now.getTime() / 3600000) + ':' + sparkKey;
  const [cache, setCache] = useState<{ version: string; sparks: Record<string, number[]> }>();
  const sparks = cache?.version === version ? cache.sparks : {};
  useEffect(() => {
    if (!active || !sparkKey || cache?.version === version) return;
    const controller = new AbortController();
    const hourly = storyRanges.find(range => range.interval === '1h')!;
    void Promise.all(sparkKey.split('|').map(async symbol => {
      try {
        const candles = await fetchStoryMarketCandles(symbol, { signal: controller.signal, count: 25 });
        const { candles: closed } = closedWindow(candles, { ...hourly, count: 24 }, Date.now(), symbol.startsWith('coin:'));
        return [symbol, closed.map(candle => candle.close)] as const;
      } catch {
        return [symbol, []] as const;
      }
    })).then(entries => {
      if (!controller.signal.aborted) setCache({ version, sparks: Object.fromEntries(entries) });
    });
    return () => controller.abort();
  }, [active, version, sparkKey, cache?.version]);

  const group = pages[0];
  if (!group) return null;
  const renderTile = (placement: MosaicPlacement) => {
    const story = group.items[placement.index];
    if (!story) return null;
    const shown = shownMarket(story);
    return (
      <TopicTile
        key={story.storySlug}
        target={restore?.key === (story.entityId ?? story.storySlug) ? { ref: tile, layout: () => {
          if (grid.current) tile.current?.measureLayout(grid.current, (_, y) => restore.position(y));
        } } : undefined}
        reduced={reduced}
        compact={!!band}
        story={story}
        kind={placement.kind}
        now={now}
        shown={shown}
        closes={shown ? sparks[shown.symbol] ?? [] : []}
        onPress={() => {
          onOpen?.(story);
          router.push(storyHref(story.storySlug, shown?.symbol ?? null, band ? story.selectedItemId : undefined));
        }}
      />
    );
  };
  const spot = group.placements.some(({ index, kind }) => {
    const story = group.items[index];
    const market = story && shownMarket(story);
    return market?.symbol.startsWith('coin:') && (market.change24hPct !== null ||
      ((kind === 'large' || kind === 'tall') && (sparks[market.symbol]?.length ?? 0) >= 2));
  });
  return <>
    {band ? <View style={{ height: band.length }}>
      {band.placements.map(slot => <View key={slot.index} style={{ position: 'absolute',
        left: slot.left, top: slot.top, width: slot.width, height: slot.height }}>
        {renderTile(slot)}
      </View>)}
    </View> : <TileGrid grid={grid} placements={group.placements} renderTile={renderTile} />}
    {spot && <MarketCredit style={{ color: FEED_TOKENS.colors.textDim, fontSize: 12, marginTop: 6 }} sources="coingecko" />}
  </>;
}

function TileGrid({ placements, renderTile, grid }: {
  grid?: React.Ref<View>;
  placements: MosaicPlacement[]; renderTile: (placement: MosaicPlacement) => React.ReactNode;
}) {
  const { fontScale, width: screenWidth } = useWindowDimensions();
  const [width, setWidth] = useState(screenWidth);
  const { leads, side, rows, columns, sideWidth, secondWidth } = mosaicLayout(placements, width, fontScale);
  return (
    <View ref={grid} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      <View style={columns === 1 ? undefined : styles.row}>
        {leads.map(slot => (
          <View key={slot.index} style={columns === 1 ? undefined : slot.index === 0 ? styles.fill : { width: secondWidth }}>
            {renderTile(slot)}
          </View>
        ))}
        {side.length ? <View style={{ width: sideWidth }}>{side.map(renderTile)}</View> : null}
      </View>
      {rows.map(row => (
        <View key={row[0]!.index} style={styles.row}>
          {row.map(slot => <View key={slot.index} style={styles.fill}>{renderTile(slot)}</View>)}
        </View>
      ))}
    </View>
  );
}

const emptyPlacements = PAGE_SLOTS.map((slot, index) => ({ ...slot, index }));

export function TopicMosaicSkeleton() {
  return <View accessible accessibilityLabel="Loading developing stories" accessibilityState={{ busy: true }}>
    <TileGrid placements={emptyPlacements} renderTile={slot => (
      <View key={slot.index} style={styles.tileFrame}>
        <View style={tileStyle(slot.kind)} />
      </View>
    )} />
  </View>;
}

function tileStyle(kind: MosaicTileKind) {
  return [styles.tile, kind === 'large' && styles.hero, kind === 'tall' && styles.tileLead, kind === 'slim' && styles.slim];
}

function TopicTile({
  target,
  reduced,
  compact,
  story,
  kind,
  now,
  shown,
  closes,
  onPress,
}: {
  target?: { ref: React.Ref<View>; layout: () => void };
  reduced: boolean;
  compact: boolean;
  story: StorySummary;
  kind: MosaicTileKind;
  now: Date;
  shown: StoryMarket | null;
  closes: number[];
  onPress: () => void;
}) {
  const lead = kind === 'large' || kind === 'tall';
  const count = storyCountLabel(story.eventCount);
  const age = storyAge(story.updatedAt, now).replace(' ago', '');
  const move = shown && shown.change24hPct !== null ? formatTileMove(shown.change24hPct) : null;
  const arrow = move && move.tone !== 'dim' ? move.tone : null;
  const showArrow = tileShowsArrow(move, kind);

  const pressed = useSharedValue(0);
  const reduceMotion = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { reduceMotion.value = reduced ? 1 : 0; }, [reduceMotion, reduced]);
  const pressedStyle = useAnimatedStyle(() => ({
    opacity: pressed.value ? 0.72 : 1,
    transform: [{ scale: reduceMotion.value ? 1 : 1 - pressed.value * 0.02 }],
  }));
  const tap = Gesture.Tap()
    .maxDistance(18)
    .onBegin(() => {
      pressed.value = 1;
    })
    .onFinalize(() => {
      pressed.value = 0;
    })
    .onEnd(() => {
      runOnJS(onPress)();
    });
  const symbol = shown?.displaySymbol.trim() || shown?.symbol.trim();
  const quote = shown && symbol && move ? `Related market ${shown.displayName} (${symbol}) ${move.text} over 24 hours` : null;
  return (
    <View ref={target?.ref} onLayout={target?.layout} style={compact ? styles.fill : styles.tileFrame}>
      <GestureDetector gesture={tap}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${story.name}, ${compact ? story.latestDevelopment + ', ' : ''}${count}${quote ? `, ${quote}` : ''}`}
          onAccessibilityTap={onPress}
          style={[tileStyle(kind), compact && { minHeight: 0, flex: 1 }, pressedStyle]}
        >
          <Text
            style={[styles.name, kind === 'large' && styles.nameLead, kind === 'tall' && styles.nameTall,
              kind === 'slim' && styles.nameSlim, showArrow && styles.withArrow]}
            textBreakStrategy="simple"
            numberOfLines={compact ? 1 : undefined}
          >
            {story.name}
          </Text>
          {lead ? <Text style={styles.excerpt} numberOfLines={compact ? (closes.length >= 2 ? 1 : 2) : shown ? 3 : 5}>{story.latestDevelopment}</Text> : null}
          <View style={styles.footer}>
            {lead && closes.length >= 2 ? <LeadSpark closes={closes} /> : null}
            {kind !== 'slim' && symbol && move ? (
              <Text style={styles.marketLabel} numberOfLines={compact ? 1 : undefined}>
                {symbol} <Text style={[styles.moveText, tileMoveColour(move)]}>{move.text}</Text>
              </Text>
            ) : null}
            {(!compact || !move || kind === 'slim') &&
              <Text style={styles.meta} numberOfLines={compact ? 1 : undefined}>{kind === 'large' && age ? `${age} · ` : ''}{count}</Text>}
          </View>
          {showArrow ? (
            <Text style={[styles.direction, { color: tileMoveColour(move)?.color }]}>
              {arrow === 'up' ? '↑' : '↓'}
            </Text>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** Only the move text and the arrow take a meaning colour; tiles stay neutral. */
function tileMoveColour(move: TileMove | null): { color: string } | null {
  if (!move) return null;
  if (move.tone === 'up') return { color: FEED_TOKENS.colors.up };
  if (move.tone === 'down') return { color: FEED_TOKENS.colors.down };
  return { color: FEED_TOKENS.colors.textDim };
}

function LeadSpark({ closes }: { closes: number[] }) {
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const last = closes[closes.length - 1] ?? min;
  const first = closes[0] ?? last;
  const up = last >= first;
  const path = closes.map((value, index) => {
    const x = (index / (closes.length - 1)) * 120;
    const y = 2 + (1 - (value - min) / span) * 24;
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(' ');
  return (
    <Svg width="100%" height={28} viewBox="0 0 120 28" preserveAspectRatio="none">
      <Path d={path} stroke={up ? FEED_TOKENS.colors.up : FEED_TOKENS.colors.down} strokeWidth={1.6} fill="none" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  fill: { flex: 1 },
  tileFrame: { flexGrow: 1, padding: 2 },
  tile: {
    flexGrow: 1,
    minHeight: 88,
    gap: 4,
    borderWidth: 1,
    borderColor: FEED_TOKENS.colors.border,
    borderRadius: 6,
    backgroundColor: FEED_TOKENS.colors.card,
    padding: 7,
  },
  hero: { backgroundColor: FEED_TOKENS.colors.lift, minHeight: 188, padding: 9 },
  tileLead: { backgroundColor: FEED_TOKENS.colors.ground, minHeight: 180 },
  slim: { backgroundColor: FEED_TOKENS.colors.screen, padding: 6 },
  name: { color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.secondary, lineHeight: 18, fontWeight: '600' },
  withArrow: { paddingRight: 16 },
  nameLead: { fontSize: FEED_TOKENS.type.cardTitle, lineHeight: 22, fontWeight: '700' },
  nameTall: { fontSize: FEED_TOKENS.type.body, lineHeight: 19, fontWeight: '700' },
  nameSlim: { fontSize: 13, lineHeight: 16 },
  excerpt: { color: FEED_TOKENS.colors.textDim, fontSize: 13, lineHeight: 16 },
  footer: { marginTop: 'auto', paddingTop: 4, gap: 4 },
  marketLabel: {
    color: FEED_TOKENS.colors.textDim,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.caption,
    lineHeight: 16,
  },
  moveText: { fontWeight: '600' },
  meta: {
    color: FEED_TOKENS.colors.textDim,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    lineHeight: 14,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  direction: { position: 'absolute', top: 6, right: 8, fontSize: FEED_TOKENS.type.secondary, fontWeight: '700' },
});
