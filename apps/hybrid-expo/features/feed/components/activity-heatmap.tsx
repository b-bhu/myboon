import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FEED_TOKENS } from '../feed-tokens';
import { formatFeedUsd } from '../feed-format';
import { formatHeatmapChange, heatmapCoverage, heatmapRows, heatmapTone } from '../token-heatmap-layout';
import type { HeatmapInterval, HeatmapToken } from '../token-heatmap.types';
import { TokenTreemap } from './token-treemap';

const c = FEED_TOKENS.colors;
const previewSize = 5;
const mapSize = 8;

export function ActivityHeatmap({ tokens, interval, stale, open }: {
  tokens: HeatmapToken[]; interval: HeatmapInterval; stale: boolean; open: (address: string) => void;
}) {
  const [list, setList] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const rows = heatmapRows(tokens);
  const { volumeOnly } = heatmapCoverage(tokens);
  const mapped = rows.slice(0, mapSize).map(row => row.token);
  const { missing, source, volumeOnly: noMappedChanges } = heatmapCoverage(list ? tokens : mapped);
  const displayed = volumeOnly && !expanded ? rows.slice(0, previewSize) : rows;
  const topPool = source === 'top pool';
  const scope = topPool ? 'top pool' : source === 'mixed' ? 'token or top pool' : 'token';
  const count = !list && !volumeOnly && mapped.length < rows.length ? 'Top ' + mapped.length + ' of ' : '';
  const ranking = count + rows.length + ' trending token' + (rows.length === 1 ? '' : 's');

  return <View style={s.section}>
    {!volumeOnly && !list && <TokenTreemap tokens={mapped} activityRows={rows} interval={interval} height={208}
      onPressToken={token => open(token.address)} />}
    <View style={s.heading}>
      <View style={s.subject}>
        <Text style={s.caption}>{ranking}{volumeOnly || list ? ' by ' : ' · Size by '}{interval} volume</Text>
        {!volumeOnly && <Text style={s.caption}>{noMappedChanges ? 'No price changes available for these tokens' :
          (list ? 'Price change' : 'Color shows price change') + ' (' + scope + ')'}</Text>}
        {!volumeOnly && missing && !noMappedChanges && <Text style={s.caption}>A dash means no change data.</Text>}
      </View>
      {!volumeOnly ? <Pressable accessibilityRole="button" onPress={() => setList(!list)} style={s.toggle}>
        <Text style={s.action}>{list ? 'Show map' : 'View list'}</Text>
      </Pressable> : null}
    </View>
    {volumeOnly ? <Text style={s.caption}>{stale
      ? 'Saved sample. Showing volume only until prices refresh.'
      : 'Price changes are unavailable. Tokens are ranked by volume.'}</Text> : null}
    {volumeOnly || list ? <View style={s.table}>
      {displayed.map(({ token, mint }, index) => {
        const change = token.priceChangePct;
        const tone = heatmapTone(change);
        const pool = token.changeScope === 'top pool';
        const volume = formatFeedUsd(token.volumeUsd, true);
        return <Pressable key={token.address} accessibilityRole="button"
          accessibilityLabel={`${token.symbol}, ${token.name}, ${token.address}, ${interval} volume ${volume}${volumeOnly ? '' : ', ' + (pool ? 'top pool' : 'token') + ' change ' + formatHeatmapChange(change)}`}
          onPress={() => open(token.address)} style={({ pressed }) => [s.row, index > 0 && s.divider, pressed && s.pressed]}>
          <Text style={s.rank}>{index + 1}</Text>
          <View style={s.subject}>
            <Text style={s.symbol}>{token.symbol}</Text>
            {mint ? <Text style={s.caption}>{mint}</Text> : null}
          </View>
          <View style={s.values}>
            <Text style={s.value}>{volume}</Text>
            {!volumeOnly ? <Text style={[s.change, tone !== 'neutral' && { color: c[tone] }]}>
              {pool && !topPool ? 'Pool ' : ''}{change === null ? '—' : formatHeatmapChange(change)}
            </Text> : null}
          </View>
          <Text style={s.arrow}>›</Text>
        </Pressable>;
      })}
      {volumeOnly && rows.length > previewSize ? <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)} style={[s.toggle, s.divider]}>
        <Text style={s.action}>{expanded ? 'Show fewer' : `View all ${rows.length} tokens`}</Text>
      </Pressable> : null}
    </View> : null}
  </View>;
}

const s = StyleSheet.create({
  section: { gap: 4 },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  caption: { color: c.textDim, fontSize: 12, lineHeight: 16 },
  toggle: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 },
  action: { color: c.accent, fontWeight: '600', fontSize: 14 },
  table: { backgroundColor: c.card, borderRadius: 10, paddingHorizontal: 12 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10, paddingVertical: 8 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  pressed: { backgroundColor: c.lift },
  rank: { color: c.textDim, fontVariant: ['tabular-nums'], fontSize: 13, minWidth: 20 },
  subject: { flex: 1, gap: 2 },
  symbol: { color: c.text, fontSize: 15, fontWeight: '700' },
  values: { alignItems: 'flex-end', gap: 2, maxWidth: '50%' },
  value: { color: c.text, fontSize: 15, fontVariant: ['tabular-nums'] },
  change: { color: c.textDim, fontSize: 13, fontVariant: ['tabular-nums'] },
  arrow: { color: c.textDim, fontSize: 18 },
});
