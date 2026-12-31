import { MarketCredit } from '@/components/MarketCredit';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { fetchStoryMarketCandles } from '../stories.api';
import * as feedTrace from '../feed-trace';
import { closedSparkWindow } from '../story-chart-cache';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { storyAge, storyCountLabel, storyHref } from '../feed-stories';
import { dropStaleMarketPrices } from '../feed-section-cache';
import {
  compactTileLayout,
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
  type RankedPlacement,
  type RankedTileMeasurement,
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
  visibleTiles?: ReadonlySet<number>;
  fontScale?: number;
  revision?: number;
  onOpen?: (story: StorySummary) => void;
  registerTile?: (key: string, node: View | null) => void;
  measureTile?: (key: string, measurement: RankedTileMeasurement) => void;
  restore?: { key: string; position: (offset: number) => void };
}

export function TopicMosaic(props: TopicMosaicProps) {
  if (props.band) return <CompactBand {...props} band={props.band} />;
  return <LegacyMosaic {...props} />;
}

function CompactBand({ band, now, fontScale = 1, onOpen, registerTile, measureTile }:
  TopicMosaicProps & { band: RankedBand }) {
  const router = useRouter();
  const time = Math.max(now.getTime(), Date.now());
  const items = dropStaleMarketPrices(band.items, time);
  const markets = items.map(story => {
    const market = shownMarket(story);
    return market && market.price! > 0 && market.asOf && Date.parse(market.asOf) <= time ? market : null;
  });
  return <View style={{ height: band.length }}>
    {band.placements.map(slot => {
      const story = items[slot.index]!;
      const shown = markets[slot.index] ?? null;
      return <View key={story.entityId ?? story.storySlug} style={{ position: 'absolute',
        left: slot.left, top: slot.top, width: slot.width, height: slot.height }}>
        <CompactTile story={story} slot={slot} fontScale={fontScale} position={band.start + slot.index}
          registerTile={registerTile} measureTile={measureTile} onPress={() => {
            onOpen?.(story);
            router.push(storyHref(story.storySlug, shown?.symbol ?? null, story.selectedItemId));
          }} />
      </View>;
    })}
  </View>;
}

function PaperFan({ size }: { size: number }) {
  const height = Math.ceil(size * 54 / 94);
  const { border, textDim, screen, text } = FEED_TOKENS.colors;
  return <View testID="story-paper-fan" accessible={false} pointerEvents="none"
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={{ width: size, height }}>
    <Svg accessible={false} width={size} height={height} viewBox="0 0 94 54" fill="none">
      <Path transform="rotate(-20 24 29)" d="M13 10h23q4 0 4 4v30q0 4-4 4H13q-4 0-4-4V14q0-4 4-4Z" fill={border} stroke={textDim} />
      <Path transform="rotate(-20 24 29)" d="M15 17h18m-18 5h18m-18 5h14" stroke={textDim} strokeWidth={2} />
      <Path transform="rotate(-6 43 26)" d="M31 6h24q4 0 4 4v32q0 4-4 4H31q-4 0-4-4V10q0-4 4-4Z" fill="#118AB2" stroke={screen} />
      <Path transform="rotate(-6 43 26)" d="M33 13h20m-20 5h20m-20 5h15" stroke={text} strokeOpacity={.7} strokeWidth={2} />
      <Path transform="rotate(14 64 26)" d="M51 4h26q4 0 4 4v35q0 4-4 4H51q-4 0-4-4V8q0-4 4-4Z" fill="#06D6A0" stroke={screen} />
      <Path transform="rotate(14 64 26)" d="M53 12h22M53 17h22m-22 5h13M57 34h14m-5-5 5 5-5 5" stroke={screen} strokeWidth={2.3} />
    </Svg>
  </View>;
}

function emphasizedExcerpt(copy: string) {
  const amount = /(?:[$€£¥₹]\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:trillion|billion|million|thousand|bn|[KMBT]))?\b|\b\d[\d,]*(?:\.\d+)?\s+(?:trillion|billion|million|thousand)\b|[+−-]?\d+(?:\.\d+)?%|\$[A-Z]{2,8}\b)/u.exec(copy);
  if (!amount) return copy;
  return <>{copy.slice(0, amount.index)}<Text style={{ color: '#91F3CF', fontWeight: '700' }}>{amount[0]}</Text>{copy.slice(amount.index + amount[0].length)}</>;
}

function CompactTile({ story, slot, fontScale, position, registerTile, measureTile, onPress }: {
  story: StorySummary; slot: RankedPlacement; fontScale: number; position: number;
  registerTile?: TopicMosaicProps['registerTile']; measureTile?: TopicMosaicProps['measureTile']; onPress: () => void;
}) {
  const feature = slot.kind === 'large';
  const first = position === 0;
  const layout = compactTileLayout(story, slot.width, fontScale, feature, first);
  const key = story.entityId ?? story.storySlug;
  const attach = useCallback((node: View | null) => registerTile?.(key, node), [key, registerTile]);
  const development = story.latestDevelopment?.trim();
  return <Pressable ref={attach} accessible accessibilityRole="button" onPress={onPress}
    accessibilityLabel={development ? `${story.name}, ${development}` : story.name}
    style={({ pressed }) => [compact.tile, { padding: layout.padding,
      backgroundColor: [FEED_TOKENS.colors.lift, FEED_TOKENS.colors.card, '#083D50'][position % 3] },
    pressed && compact.pressed]}>
    <View key={layout.signature} style={{ flexShrink: 0, gap: layout.gap }}
      onLayout={measureTile ? event => {
        // Measure the natural content, independently of the shared row height.
        const content = event.nativeEvent.layout.height;
        if (!Number.isFinite(content) || content <= 0) return;
        measureTile(key, {
          signature: layout.signature,
          height: Math.max(layout.minimum, Math.ceil(content) + 2 * layout.padding + 6),
        });
      } : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: layout.gap }}>
        <Text textBreakStrategy="simple" style={{ flex: 1, color: FEED_TOKENS.colors.text, fontWeight: '800', letterSpacing: -.5,
          fontSize: layout.title, lineHeight: layout.titleLine }}>{story.name}</Text>
        {first && <PaperFan size={layout.fan} />}
      </View>
      {!!layout.excerpt && <Text textBreakStrategy="simple" style={{ color: FEED_TOKENS.colors.text, letterSpacing: -.2,
        fontWeight: first ? '500' : '400',
        fontSize: layout.body, lineHeight: layout.bodyLine }}>{emphasizedExcerpt(layout.excerpt)}</Text>}
    </View>
  </Pressable>;
}

const compact = StyleSheet.create({
  tile: { flex: 1, borderRadius: 15 },
  pressed: { opacity: .8 },
});

function LegacyMosaic({ stories, now, active = true, revision = 0, onOpen, restore }: TopicMosaicProps) {
  const router = useRouter();
  const grid = useRef<View>(null);
  const tile = useRef<View>(null);
  const reduced = useReducedMotion();
  const pages = mosaicPages(stories, true);
  // A refreshed list can carry a newer quote for the same primary symbol.
  // Never let an older response (including an empty one) mask the new read.
  const symbols = pageSparkSymbols(pages, 0).join('|');
  const version = revision + ':' + Math.floor(now.getTime() / 3600000) + ':' + symbols;
  const [cache, setCache] = useState<{ version: string; sparks: Record<string, number[]> }>();
  const sparks = cache?.version === version ? cache.sparks : {};
  const requestedVersion = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!active || !symbols) {
      requestedVersion.current = undefined;
      return;
    }
    if (cache?.version === version) {
      if (requestedVersion.current !== version) {
        for (const symbol of symbols.split('|')) {
          if (cache.sparks[symbol]?.length) feedTrace?.feedTraceDecision?.('tileCandles', 'cache');
        }
      }
      requestedVersion.current = version;
      return;
    }
    requestedVersion.current = version;
    const controller = new AbortController();
    void Promise.all(symbols.split('|').map(async symbol => {
      try {
        const candles = await fetchStoryMarketCandles(symbol, { signal: controller.signal, count: 25, tracePurpose: 'tileCandles' });
        const { candles: closed } = closedSparkWindow(candles, Date.now(), symbol.startsWith('coin:'));
        return [symbol, closed.map(candle => candle.close)] as const;
      } catch {
        return [symbol, []] as const;
      }
    })).then(entries => {
      if (!controller.signal.aborted) setCache({ version, sparks: Object.fromEntries(entries) });
    });
    return () => controller.abort();
  }, [active, version, symbols, cache?.version]);

  const group = pages[0];
  if (!group) return null;
  const renderTile = (placement: MosaicPlacement) => {
    const story = group.items[placement.index];
    if (!story) return null;
    const shown = shownMarket(story);
    const onPress = () => {
      onOpen?.(story);
      router.push(storyHref(story.storySlug, shown?.symbol ?? null));
    };
    return (
      <TopicTile
        key={story.storySlug}
        target={restore?.key === (story.entityId ?? story.storySlug) ? { ref: tile, layout: () => {
          if (grid.current) tile.current?.measureLayout(grid.current, (_, y) => restore.position(y));
        } } : undefined}
        reduced={reduced}
        story={story}
        kind={placement.kind}
        now={now}
        shown={shown}
        closes={shown ? sparks[shown.symbol] ?? [] : []}
        onPress={onPress}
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
    <TileGrid grid={grid} placements={group.placements} renderTile={renderTile} />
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
  story,
  kind,
  now,
  shown,
  closes,
  onPress,
}: {
  target?: { ref: React.Ref<View>; layout: () => void };
  reduced: boolean;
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
    <View ref={target?.ref} onLayout={target?.layout} style={styles.tileFrame}>
      <GestureDetector gesture={tap}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${story.name}, ${count}${quote ? `, ${quote}` : ''}`}
          onAccessibilityTap={onPress}
          style={[tileStyle(kind), pressedStyle]}
        >
          <Text
            style={[styles.name, kind === 'large' && styles.nameLead, kind === 'tall' && styles.nameTall,
              kind === 'slim' && styles.nameSlim, showArrow && styles.withArrow]}
            textBreakStrategy="simple"
          >
            {story.name}
          </Text>
          {lead ? <Text style={styles.excerpt} numberOfLines={shown ? 3 : 5}>{story.latestDevelopment}</Text> : null}
          <View style={styles.footer}>
            {lead && closes.length >= 2 ? <LeadSpark closes={closes} /> : null}
            {kind !== 'slim' && symbol && move ? (
              <Text style={styles.marketLabel}>
                {symbol} <Text style={[styles.moveText, tileMoveColour(move)]}>{move.text}</Text>
              </Text>
            ) : null}
            <Text style={styles.meta}>{kind === 'large' && age ? `${age} · ` : ''}{count}</Text>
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

function LeadSpark({ closes, height = 28, color }: { closes: number[]; height?: number; color?: string }) {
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
    <Svg width="100%" height={height} viewBox="0 0 120 28" preserveAspectRatio="none" accessible={false}>
      {color && <Path d={path + ' L120 28 H0 Z'} fill={color} opacity={.08} />}
      <Path d={path} stroke={color ?? (up ? FEED_TOKENS.colors.up : FEED_TOKENS.colors.down)} strokeWidth={1.6}
        vectorEffect={color ? 'non-scaling-stroke' : undefined} fill="none" />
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
