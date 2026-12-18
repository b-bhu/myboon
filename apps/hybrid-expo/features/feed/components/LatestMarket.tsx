import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, ClipPath, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory } from '@myboon/shared/market-data';
import { MarketCredit } from '@/components/MarketCredit';
import { formatFeedUsd } from '../feed-format';
import { timeMs } from '../inline-replay';
import { latestDay, latestStamp } from '../latest-time';
import { firstClose, HOUR, HOURS, latestInstrument, nearestReport, useLatestHistory } from '../latest-market';

type Props = {
  items: TimelineUpdate[];
  index: number;
  endMs: number;
  active: boolean;
  onSelect?: (index: number) => void;
  onInteraction?: (active: boolean) => void;
  detail?: boolean;
  header?: ReactNode;
};

export function LatestMarket(props: Props) {
  const { items, index, detail, endMs, active, header } = props;
  const asset = latestInstrument(items, detail ? items[index] : undefined);
  const eligible = asset && (!detail || timeMs(items[index]!.publishedAt) >= endMs - HOURS * HOUR);
  const { history, retry } = useLatestHistory(eligible ? asset.instrument : undefined, endMs, active);
  if (!eligible) return <>{header}</>;
  if (history === null) return <View style={[s.row, detail && s.panel]}>
    {header}
    <Pressable accessibilityRole="button" onPress={retry} hitSlop={8}>
      <Text style={s.small}>Price unavailable · Retry</Text>
    </Pressable>
  </View>;
  if (!history) return <View style={detail && [s.panel, { minHeight: 236 }]}>
    <View style={s.row}>
      {header}
      <View accessible accessibilityLabel="Loading price" style={s.placeholder} />
    </View>
    <View style={[s.track, detail && { marginTop: 50, height: 82 }]} />
  </View>;
  return <Chart {...props} history={history} ticker={asset.ticker}
    key={history.instrument + history.to + (detail ? items[index]!.id : '')} />;
}

function percent(value: number, base: number) {
  const change = (value / base - 1) * 100;
  return <Text style={{ color: change < 0 ? '#ff86a0' : '#42e4bf', fontWeight: '700', fontSize: 13 }}>
    {(change > 0 ? '+' : '') + change.toFixed(2) + '%'}
  </Text>;
}

function Chart({ items, index, endMs, header, detail, history, ticker, onSelect, onInteraction, active }:
  Props & { history: MarketHistory; ticker: string }) {
  const [width, setWidth] = useState(320);
  const [cursor, inspect] = useState<number>();
  const start = endMs - HOURS * HOUR;
  const publication = timeMs(items[index]!.publishedAt);
  const points = history.points;
  const first = firstClose(history, publication);
  const point = points[cursor ?? HOURS]!;
  const quote = formatFeedUsd(point.close);
  const stamp = latestStamp(timeMs(point.time));
  const values = points.map(p => p.close);
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  // Leave the open hour empty. A report can land beyond the last hourly close.
  const extent = Math.max(HOURS, (timeMs(items[0]!.publishedAt) - start) / HOUR);
  const x = (hour: number) => 8 + Math.max(0, hour) / extent * (width - 16);
  const y = (price: number) => (detail ? 74 : 43) - (price - min) / span * (detail ? 66 : 37);
  const path = points.map((p, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(p.close)).join('');
  const pin = x((publication - start) / HOUR);

  // A native Modal's ScrollView can keep the responder while still delivering
  // raw touches. Use the same direction lock and final coordinate in either case.
  const touch = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const finish = () => {
    if (touch.current?.dragging) onInteraction?.(false);
    touch.current = null;
    if (!detail) inspect(undefined);
  };
  const interaction = useRef(onInteraction);
  interaction.current = onInteraction;
  useEffect(() => () => {
    if (touch.current?.dragging) interaction.current?.(false);
    touch.current = null;
  }, [active]);
  const move = ({ nativeEvent }: GestureResponderEvent) => {
    const hour = Math.min(extent, Math.max(0, (nativeEvent.locationX - 8) / (width - 16) * extent));
    inspect(Math.min(HOURS, Math.round(hour)));
    const nearest = nearestReport(items, start + hour * HOUR);
    if (!detail && nearest !== index) onSelect?.(nearest);
  };
  const horizontal = ({ nativeEvent: e }: GestureResponderEvent) => {
    const begun = touch.current;
    if (!begun || !active) return false;
    if (begun.dragging) return true;
    const dx = Math.abs(e.pageX - begun.x), dy = Math.abs(e.pageY - begun.y);
    if (dy > 5 && dy >= dx) touch.current = null;
    return dx > 5 && dx > dy;
  };
  const drag = (event: GestureResponderEvent) => {
    if (!horizontal(event) || !touch.current) return;
    if (!touch.current.dragging) {
      touch.current.dragging = true;
      onInteraction?.(true);
    }
    move(event);
  };
  const release = (event: GestureResponderEvent) => {
    const begun = touch.current;
    if (!begun) return;
    const e = event.nativeEvent;
    const tap = Math.abs(e.pageY - begun.y) <= 5 && Math.abs(e.pageX - begun.x) <= 5;
    if (active && (tap || horizontal(event))) move(event);
    finish();
  };
  const plot = <View accessible accessibilityRole="adjustable"
    accessibilityLabel={detail ? 'Inspect hourly USD closes' : 'Select report'}
    accessibilityValue={detail ? { min: 0, max: HOURS, now: cursor ?? HOURS, text: quote + ', ' + stamp }
      : { text: latestStamp(publication) + ' ' + items[index]!.headline }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={({ nativeEvent }) => {
      const step = nativeEvent.actionName === 'increment' ? 1 : -1;
      if (detail) inspect(Math.min(HOURS, Math.max(0, (cursor ?? HOURS) + step)));
      else onSelect?.(Math.min(items.length - 1, Math.max(0, index - step)));
    }}
    onLayout={e => setWidth(Math.max(17, e.nativeEvent.layout.width))}
    onTouchStart={({ nativeEvent: e }) => { touch.current = { x: e.pageX, y: e.pageY, dragging: false }; }}
    onMoveShouldSetResponder={horizontal}
    onResponderGrant={drag} onResponderRelease={release} onResponderTerminate={finish}
    onTouchMove={drag} onTouchCancel={finish} onTouchEnd={release}>
    <View pointerEvents="none">
      <Svg width="100%" height={detail ? 82 : 56} viewBox={'0 0 ' + width + (detail ? ' 82' : ' 64')} preserveAspectRatio="none">
        {detail ? <>
          <Defs><ClipPath id="since"><Rect x={pin} width={width} height={82} /></ClipPath></Defs>
          <Path d={[17,42,67].map(v => 'M8 ' + v + 'H' + x(HOURS)).join('')} stroke="#174554" strokeDasharray="3 3" />
          <Path d={path} stroke="#92bcc9" fill="none" strokeWidth={1.8} />
          <Path d={path} clipPath="url(#since)" stroke="#42e4bf" fill="none" strokeWidth={2.2} />
          <Path d={'M' + pin + ' 0V82'} stroke="#ffd166" strokeDasharray="3 3" />
          <Path d={'M' + (pin - 4) + ' 0h8l-4 5z'} fill="#ffd166" />
          <Circle cx={x(cursor ?? HOURS)} cy={y(point.close)} r={4} fill="white" stroke="#031f2c" />
        </> : <>
          <Defs><LinearGradient id="area" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0" stopColor="#40daca" stopOpacity={0.32} />
            <Stop offset="1" stopColor="#40daca" stopOpacity={0.01} />
          </LinearGradient></Defs>
          <Path d={path + 'V54H8Z'} fill="url(#area)" />
          <Path d={path} stroke="#6aebdc" fill="none" strokeWidth={1.8} strokeLinejoin="round" />
          <Path d={'M8 56H' + x(HOURS) + points.map((_, i) => 'M' + x(i) + ' 56v-' + (i % 6 ? 4 : 9)).join('')} stroke="#407185" />
          {items.map(item => {
            const at = x((timeMs(item.publishedAt) - start) / HOUR);
            return <Circle key={item.id} cx={at} cy={56} r={3} fill="#b5dce5" />;
          })}
          <Path d={items.map(item => 'M' + x((timeMs(item.publishedAt) - start) / HOUR) + ' 56V4').join('')}
            stroke="#7cadae" opacity={0.55} strokeDasharray="2 3" />
          <Path d={'M' + pin + ' 1V56'} stroke="#ffd166" strokeWidth={1.5} />
          <Circle cx={pin} cy={56} r={7} fill="#ffd166" opacity={0.2} />
          <Circle cx={pin} cy={56} r={4} fill="#ffd166" />
          {cursor !== undefined && <Path d={'M' + x(cursor) + ' 0V56'} stroke="white" />}
        </>}
      </Svg>
    </View>
  </View>;

  if (!detail) return <>
    <View style={s.row}>
      {header}
      <Text style={s.summary}>
        {cursor === undefined ? ticker : stamp}{'\u2002'}
        <Text style={s.quote}>{quote}</Text>
        {cursor === undefined && <>{'\u2002'}{percent(point.close, values[0]!)}<Text style={s.axis}>{'\u00a0\u00a0'}48h</Text></>}
      </Text>
    </View>
    {plot}
    <View style={s.row}>
      <Text style={s.axis}>{latestDay(start)}</Text>
      <Text style={s.axis}>Hourly · USD</Text>
      <Text style={s.axis}>{latestDay(start + extent * HOUR)}</Text>
    </View>
    <MarketCredit style={s.axis} sources="CoinGecko" />
  </>;

  return <View style={s.panel}>
    <View style={s.row}>
      <Text style={s.title}>{ticker ? ticker + ' / USD' : 'USD'}</Text>
      <MarketCredit standalone style={s.small} detail="48h" sources="CoinGecko" />
    </View>
    <View style={s.row}><Text style={[s.quote, { fontSize: 25 }]}>{quote}</Text><Text style={s.small}>{stamp}</Text></View>
    {plot}
    <View style={s.row}>
      <Text style={[s.small, { color: '#ffd166' }]}>Published · {latestStamp(publication)}</Text>
      <Text style={s.small}>Hourly closes</Text>
    </View>
    <View style={s.move}>
      <Text style={s.body}>{!first ? 'Waiting for the first hourly close after publication'
        : timeMs(point.time) < publication ? 'This close predates the report'
        : point === first ? 'First hourly close at or after publication'
        : <>{percent(point.close, first.close)} since the first close at or after publication</>}</Text>
      {first && <Text style={s.small}>First close · {formatFeedUsd(first.close)} · {latestStamp(timeMs(first.time))}</Text>}
    </View>
  </View>;
}

const s = StyleSheet.create({
  placeholder: { height: 13, width: 132, borderRadius: 4, backgroundColor: '#103444' },
  track: { height: 56, marginBottom: 13, borderBottomWidth: 1, borderColor: '#215367', backgroundColor: '#0c374133' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 6 },
  panel: { backgroundColor: '#031f2c', borderColor: '#174554', borderTopWidth: 1, borderBottomWidth: 1, padding: 12, gap: 5 },
  move: { borderTopWidth: 1, borderColor: '#174554', marginTop: 5, paddingTop: 8, gap: 3 },
  axis: { color: '#97bac7', fontSize: 10 },
  summary: { color: '#a4c2ce', fontSize: 12, textAlign: 'right', maxWidth: '100%' },
  small: { color: '#a4c2ce', fontSize: 12 },
  quote: { color: '#f4faf9', fontWeight: '700', fontSize: 16, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  title: { color: '#f4faf9', fontWeight: '700', fontSize: 14 },
  body: { color: '#f4faf9', fontSize: 13, lineHeight: 19 },
});
