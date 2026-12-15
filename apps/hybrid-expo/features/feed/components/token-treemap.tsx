import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { formatFeedUsd } from '../feed-format';
import { formatHeatmapChange, heatmapColor, heatmapRows, layoutVolumeTreemap } from '../token-heatmap-layout';
import type { HeatmapInterval, HeatmapToken } from '../token-heatmap.types';

interface TokenTreemapProps {
  tokens: HeatmapToken[];
  /** Activity limits the map, but duplicate tickers must consider the whole sample. */
  activityRows?: ReturnType<typeof heatmapRows>;
  height: number;
  interval: HeatmapInterval;
  onPressToken: (token: HeatmapToken) => void;
}

/**
 * Volume treemap shared by the Market slide (168 tall) and the Market screen
 * (220 tall) — issue #500. Same tile semantics as the full heatmap: area is
 * the token's volume share, colour the price change, tiles 44dp or larger are
 * tappable (they open the token sheet), text appears only when the tile fits
 * it at the current font scale.
 */
export function TokenTreemap({ tokens, height, interval, onPressToken, activityRows }: TokenTreemapProps) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const tiles = useMemo(() => layoutVolumeTreemap(tokens, width, height), [tokens, width, height]);
  const mints = useMemo(() => new Map((activityRows ?? heatmapRows(tokens))
    .map(({ token, mint }) => [token.address, mint])), [tokens, activityRows]);

  return (
    <View
      accessibilityLabel={`${interval} trading-volume treemap`}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.width;
        if (next > 0 && next !== width) setWidth(next);
      }}
      style={[styles.map, { height }]}
    >
      {tiles.map((tile) => {
        const { token } = tile;
        const mint = mints.get(token.address);
        const interactive = tile.width >= 44 && tile.height >= 44;
        const showText = tile.width >= 56 * fontScale && tile.height >= 48 * fontScale;
        const roomy = tile.width >= 120 * fontScale && tile.height >= 110 * fontScale;
        const content = activityRows ? (
          <ActivityLabel token={token} mint={mint} width={tile.width / fontScale} height={tile.height / fontScale} />
        ) : showText ? (
          <View pointerEvents="none" style={styles.copy}>
            <Text accessible={false} numberOfLines={1} style={[styles.symbol, roomy && styles.largeSymbol]}>{token.symbol}</Text>
            {mint && tile.height >= 68 * fontScale ? <Text accessible={false} numberOfLines={1} style={styles.change}>{mint}</Text> : null}
            <Text accessible={false} numberOfLines={1} style={[styles.change, roomy && styles.largeChange]}>{token.priceChangePct === null ? '—' : formatHeatmapChange(token.priceChangePct)}</Text>
          </View>
        ) : null;
        const tileStyle = [styles.tile, activityRows && styles.activityTile, { left: tile.x, top: tile.y, width: tile.width, height: tile.height, backgroundColor: heatmapColor(token.priceChangePct) }];
        return interactive ? (
          <Pressable
            key={token.address}
            accessibilityRole="button"
            accessibilityLabel={`${token.symbol}, ${token.name}, ${mint ? token.address + ', ' : ''}${interval} ${token.changeScope ?? 'token'} price change ${formatHeatmapChange(token.priceChangePct)}, ${interval} volume ${formatFeedUsd(token.volumeUsd, true)}`}
            onPress={() => onPressToken(token)}
            style={({ pressed }) => [tileStyle, pressed && styles.pressed]}
          >
            {content}
          </Pressable>
        ) : (
          <View key={token.address} accessible={false} style={tileStyle}>{content}</View>
        );
      })}
    </View>
  );
}

function ActivityLabel({ token, mint, width, height }: {
  token: HeatmapToken; mint?: string | null; width: number; height: number;
}) {
  if (width < 30 || height < 20) return null;
  const roomy = width >= 114 && height >= 88;
  const showChange = width >= 44 && height >= 40;
  const showMint = mint && width >= 56 && height >= 54;
  const showVolume = roomy && !showMint;
  return <View pointerEvents="none" style={styles.activityCopy}>
    <Text accessible={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72}
      style={[styles.activitySymbol, roomy && styles.heroSymbol]}>{token.symbol}</Text>
    {showMint ? <Text accessible={false} numberOfLines={1} style={styles.change}>{mint}</Text> : null}
    {showChange && <Text accessible={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}
      style={[styles.activityChange, roomy && styles.heroChange]}>
      {token.priceChangePct === null ? '—' : formatHeatmapChange(token.priceChangePct)}
    </Text>}
    {showVolume && <Text accessible={false} numberOfLines={1} style={styles.volume}>
      {formatFeedUsd(token.volumeUsd, true)} vol
    </Text>}
  </View>;
}

const styles = StyleSheet.create({
  activityTile: { borderWidth: 1.25, borderRadius: 4 },
  activityCopy: { alignItems: 'center', paddingHorizontal: 3, gap: 1 },
  activitySymbol: { color: '#FFFFFF', fontSize: 14, lineHeight: 18, fontWeight: '800' },
  heroSymbol: { fontSize: 22, lineHeight: 27 },
  activityChange: { color: '#FFFFFF', fontSize: 12, lineHeight: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  heroChange: { fontSize: 15, lineHeight: 20 },
  volume: { color: '#FFFFFF', fontSize: 11, marginTop: 5, fontVariant: ['tabular-nums'] },
  map: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#031F2C',
    borderRadius: 8,
  },
  tile: {
    position: 'absolute',
    borderWidth: 0.75,
    borderColor: '#082D39',
    overflow: 'hidden',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.76,
  },
  copy: {
    padding: 7,
    gap: 4,
  },
  symbol: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
  },
  largeSymbol: {
    fontSize: 25,
    lineHeight: 32,
  },
  change: {
    color: '#FFFFFF',
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  largeChange: {
    fontSize: 17,
    lineHeight: 24,
  },
});
