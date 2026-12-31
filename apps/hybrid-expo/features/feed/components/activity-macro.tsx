import { MarketCredit } from '@/components/MarketCredit';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { decodeIndicator, type Indicator, type Kind } from '../indicator-data';
import * as feedTrace from '../feed-trace';
import { FEED_TOKENS } from '../feed-tokens';
import { FeedSheet } from './ui/FeedSheet';

const c = FEED_TOKENS.colors;
type Flow = Extract<Indicator, { kind: 'us-etf-flows' }>['items'][number];
const timestamp = (date: string) => new Date(date).toISOString().slice(0, 16).replace('T', ' · ') + ' UTC';
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', signDisplay: 'exceptZero', maximumFractionDigits: 2,
});
const status = (row: Flow) => row.status === 'missing' ? 'Report missing' : row.status === 'closed'
  ? 'Market closed' : row.status;
const isBitcoin = (row: Flow) => row.assetId === 'bitcoin' || row.assetId === 'btc';

function useIndicator(kind: Kind) {
  const [attempt, refresh] = useState(0);
  const [result, set] = useState<Indicator | 'loading' | null>();
  useEffect(() => {
    const controller = new AbortController();
    const feedRead = feedTrace?.startFeedRead?.('indicators', controller.signal);
    void fetchWithTimeout(resolveApiBaseUrl() + '/market/indicators/' + kind,
      { signal: controller.signal, feedRead, traceHttpBody: true })
      .then(async response => {
        const raw = await response.json();
        feedRead?.parsed();
        if (controller.signal.aborted) return;
        if (response.status === 503 && raw?.retryable === false) {
          feedRead?.finish('rejected');
          set(undefined);
        } else {
          const decoded = response.ok ? decodeIndicator(kind, raw) : null;
          feedRead?.finish(!response.ok ? 'rejected' : !decoded ? 'invalid' : decoded.items.length ? 'success' : 'empty');
          set(decoded);
        }
      }).catch(() => {
        feedRead?.finish(controller.signal.aborted ? 'aborted' : 'invalid');
        if (!controller.signal.aborted) set(null);
      });
    return () => controller.abort();
  }, [kind, attempt]);
  return { kind, result, retry: () => { set('loading'); refresh(n => n + 1); } };
}

function Gauge({ value, width }: { value: number; width: number }) {
  const arc = 'M5 33a27 27 0 0 1 54 0';
  const step = 27 * Math.PI / 5;
  return <Svg width={width} height={width * 39 / 64} viewBox="0 0 64 39">
    <Path d={arc} stroke={c.border} fill="none" strokeWidth={7} />
    {[c.down, '#f59e72', c.accent, '#71d6ac', c.up].map((color, i) =>
      <Path key={color} d={arc} stroke={color} strokeWidth={7} fill="none"
        strokeDasharray={[0.9 * step, 5 * step]} strokeDashoffset={-i * step} />)}
    <G transform={'rotate(' + (value * 1.8 - 90) + ' 32 33)'}>
      <Path d="M29 33L32 10L35 33Z" fill={c.text} />
      <Circle cx={32} cy={33} r={4} fill={c.text} />
    </G>
  </Svg>;
}

function Bars({ values, width }: { values: number[]; width: number }) {
  if (values.length < 2) return null;
  const peak = Math.max(...values.map(Math.abs)) || 1;
  const step = 82 / values.length;
  return <Svg width={width} height={width * 40 / 82} viewBox="0 0 82 40">
    <Path d="M0 20H82" stroke={c.textFaint} />
    {values.map((n, i) => {
      const height = Math.abs(n) / peak * 19;
      return <Rect key={i} x={(i + 0.15) * step} width={step * 0.7} y={n > 0 ? 20 - height : 20}
        height={height} rx={1} fill={n < 0 ? c.down : c.up} />;
    })}
  </Svg>;
}

function reading(data: Indicator) {
  if (data.kind === 'sentiment') {
    const row = data.items[0];
    if (!row) return;
    const classification = 'classification' in row && typeof row.classification === 'string' ? row.classification : '';
    const change = row.priorChange;
    const gauge = row.scale === '0–100' && row.value >= 0 && row.value <= 100;
    return {
      title: data.stale || !gauge ? 'Sentiment' : 'Fear & Greed',
      value: String(row.value), classification, color: c.text,
      graphic: (width: number) => gauge && <Gauge value={row.value} width={width} />,
      caption: change == null ? undefined : change === 0 ? 'Unchanged from previous reading'
        : (change > 0 ? 'Up ' : 'Down ') + Math.abs(change) + (Math.abs(change) === 1 ? ' point' : ' points') + ' since previous reading',
      facts: <>
        {change != null && <Fact label="Previous reading" value={String(Number((row.value - change).toFixed(6)))} />}
        <Fact label="Scale" value={row.value + ' · ' + row.scale} />
        <Fact label="Observed" value={timestamp(row.observedAt)} />
      </>,
    };
  }
  const latest = data.items[0];
  if (!latest) return;
  const today = data.items.filter(row => row.tradingDate === latest.tradingDate);
  const row = today.find(isBitcoin) ?? today.find(item => item.netFlow != null) ?? latest;
  const bitcoin = isBitcoin(row);
  const asset = bitcoin ? 'BTC' : row.assetId;
  // Never backfill a missing current report or combine different assets into one series.
  const values = data.items.filter(r => r.assetId === row.assetId && r.netFlow != null)
    .slice(0, 7).reverse().map(r => r.netFlow!);
  const amount = row.netFlow;
  return {
    title: amount == null ? 'US ETF net flows' : 'US ' + asset + ' ETFs',
    value: amount == null ? (row.status === 'closed' ? 'Closed' : 'Awaiting report') : usd.format(amount),
    classification: row.status === 'preliminary' ? 'Preliminary' : '',
    color: !amount ? c.text : amount > 0 ? c.up : c.down,
    graphic: (width: number) => amount != null && <Bars values={values} width={width} />,
    caption: 'US ' + (bitcoin ? 'Bitcoin' : asset) + ' ETFs · ' + row.tradingDate,
    facts: <>
      {values.length >= 2 && amount != null && <Text style={s.meta}>Net flows · {values.length} reported trading days · {asset}</Text>}
      {data.items.map(item => <View key={item.assetId + ':' + item.tradingDate} style={s.fact}>
        <Text style={s.body}>{item.assetId} · {item.tradingDate} US</Text>
        <Text style={s.meta}>{item.netFlow == null ? status(item) :
          item.netFlow.toLocaleString('en-US', { style: 'currency', currency: 'USD', signDisplay: 'exceptZero' }) +
          ' · ' + status(item) + ' · Revision ' + item.revision}</Text>
      </View>)}
    </>,
  };
}

function Fact({ label, value }: { label: string; value: string }) {
  return <View style={s.fact}><Text style={s.meta}>{label}</Text><Text style={s.body}>{value}</Text></View>;
}

function Retry({ onPress, label }: { onPress: () => void; label: string }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={s.button}>
    <Text style={s.action}>{label}</Text>
  </Pressable>;
}

function Tile({ source }: { source: ReturnType<typeof useIndicator> }) {
  const [open, toggle] = useState(false);
  const { result, kind, retry } = source;
  feedTrace?.useActivityTraceStatus?.(result === undefined ? undefined : result === 'loading' ? 'loading'
    : result === null ? 'failed' : result.items.length ? 'useful' : 'empty');
  const title = kind === 'sentiment' ? 'Sentiment' : 'US ETF net flows';
  if (!result || result === 'loading') return <View style={s.cell}>
    <Text style={s.meta}>{result === 'loading' ? 'Loading ' + title + '…' : 'Couldn’t load ' + title + '.'}</Text>
    {result === null && <Retry label="Retry" onPress={retry} />}
  </View>;
  const item = reading(result);
  const label = item?.title ?? title;
  const value = item?.value ?? 'No observations reported';
  return <>
    <Pressable accessibilityRole="button" style={s.tile} onPress={() => toggle(v => !v)}
      accessibilityLabel={[label, value, item?.classification, item?.caption, result.stale && 'Stale'].filter(Boolean).join(', ')}>
      {item?.graphic(46)}
      <View style={s.copy}>
        <Text style={s.meta}>{label}</Text>
        <Text style={[s.value, { color: item?.color ?? c.text }]}>{value}
          {!!item?.classification && <Text style={s.action}> {item.classification}</Text>}
        </Text>
        {result.stale && <Text style={s.action}>Stale</Text>}
      </View>
    </Pressable>
    {open && <FeedSheet visible onClose={() => toggle(false)}>
      <View style={s.toolbar}>
        <Text style={s.heading}>{kind === 'sentiment' ? label : 'US crypto ETF flows'}</Text>
        <Pressable accessibilityRole="button" style={s.button} onPress={() => toggle(false)}><Text style={s.action}>Close</Text></Pressable>
      </View>
      {result.stale && <View style={s.toolbar}>
        <Text style={s.action}>Stale observations</Text>
        <Retry label="Retry" onPress={() => { toggle(false); retry(); }} />
      </View>}
      <View style={s.reading}>
        {item?.graphic(136)}
        <Text style={[s.heading, { color: item?.color ?? c.text }]}>{value}{item?.classification ? ' · ' + item.classification : ''}</Text>
        {!!item?.caption && <Text style={s.body}>{item.caption}</Text>}
      </View>
      {item?.facts}
      <Text style={s.source}>{result.provider} · {result.scope} · As of {timestamp(result.asOf)}</Text>
      <MarketCredit standalone style={s.meta} sources={result.attribution} detail={'Updated ' + timestamp(result.updatedAt)} />
    </FeedSheet>}
  </>;
}

function Strip() {
  const sentiment = useIndicator('sentiment');
  const funds = useIndicator('us-etf-flows');
  const visible = [sentiment, funds].filter(source => source.result !== undefined);
  if (!visible.length) return null;
  const credits = visible.flatMap(({ result }) => result && result !== 'loading' && /coingecko/i.test(result.attribution)
    ? [result.attribution] : []);
  return <><View style={s.strip}>
    {visible.map((source, index) => <View key={source.kind} style={[s.cell, index > 0 && s.divider]}>
      <Tile source={source} />
    </View>)}
  </View>
    <MarketCredit style={s.meta} sources={credits} />
  </>;
}

export function ActivityMacro({ active }: { active: boolean }) {
  return active ? <Strip /> : null;
}

const s = StyleSheet.create({
  strip: { flexDirection: 'row', backgroundColor: c.ground, borderColor: c.border, borderWidth: 1, borderRadius: 8, paddingVertical: 10 },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  divider: { borderLeftColor: c.border, borderLeftWidth: 1 },
  tile: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, paddingHorizontal: 6 },
  copy: { flexShrink: 1, gap: 2 },
  value: { fontWeight: '600', fontSize: 16, fontVariant: ['tabular-nums'] },
  action: { fontWeight: '600', fontSize: 13, color: c.accent },
  meta: { fontSize: 12, color: c.textDim },
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  heading: { color: c.text, fontSize: 21, fontWeight: '700', flexShrink: 1 },
  reading: { alignItems: 'center', backgroundColor: c.card, borderRadius: 10, borderColor: c.border, borderWidth: 1, padding: 18, gap: 8, marginVertical: 14 },
  fact: { borderBottomWidth: 1, borderBottomColor: c.border, paddingVertical: 10, gap: 4 },
  body: { color: c.text, fontSize: 15 },
  source: { color: c.textDim, fontSize: 12, marginTop: 16, marginBottom: 4 },
});
