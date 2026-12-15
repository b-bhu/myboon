import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { validMint } from '../../token-detail/state';
import { timeAgoLong } from '../feed-wallets';
import { formatFeedUsd } from '../feed-format';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { readEvent } from '../activity-timeline';
import { FeedSheet } from './ui/FeedSheet';

const c = FEED_TOKENS.colors;
const down = '#ff7794';
const mono = monoFontFamily();

function Pressure({ sell }: { sell: number }) {
  const pct = Math.round(sell);
  return <View style={s.pressure}>
    <View style={s.row}>
      <Text style={[s.split, { color: c.up }]}>Buy {100 - pct}%</Text>
      <Text style={[s.split, { color: down }]}>Sell {pct}%</Text>
    </View>
    <View style={s.meter}>
      <View style={{ width: `${100 - sell}%`, backgroundColor: c.up }} />
      <View style={s.ticks}>{Array.from({ length: 40 }, (_, i) => <View key={i} style={s.tick} />)}</View>
    </View>
  </View>;
}

function amount({ value, unit, signed }: ActivityEvent['metric']) {
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  const n = Math.abs(value);
  return sign + (unit === 'usd' ? formatFeedUsd(n, true) : unit === 'rank' ? '#' + n : n + (unit === 'percent' ? '%' : ''));
}

export function EventCard({ event, onOpen }: { event: ActivityEvent; onOpen?: (id: string) => void }) {
  const { pressure, metric, kind, symbol } = event;
  const sell = pressure && 100 * (pressure.sellUsd / (pressure.sellUsd + pressure.buyUsd));
  const direction = sell != null ? 50 - sell : metric.signed ? metric.value : 0;
  const content = <>
    <View style={s.row}>
      <View style={s.badge}>{symbol ? <Text style={s.action}>{symbol[0]}</Text>
        : <MaterialIcons name="explore" size={17} color={c.accent} />}</View>
      <Text style={s.kind}>{kind[0].toUpperCase() + kind.slice(1)}</Text>
      <Text style={[s.caption, { flex: 1 }]}>{timeAgoLong(event.observedAt)}</Text>
      {onOpen && <MaterialIcons name="chevron-right" color={c.textDim} size={18} />}
    </View>
    <Text style={s.headline}>{event.headline}</Text>
    <Text style={s.caption}>{[event.subject, event.window].filter(Boolean).join(' · ')}</Text>
    {sell != null && <Pressure sell={sell} />}
    <View style={s.number}>
      <Text style={[s.amount, { color: direction < 0 ? down : direction > 0 ? c.up : c.text }]}>{amount(metric)}</Text>
      <Text style={s.caption}>{metric.label}</Text>
    </View>
  </>;
  return onOpen ? <Pressable accessibilityRole="button" onPress={() => onOpen(event.id)}
    style={({ pressed }) => [s.card, pressed && { backgroundColor: c.lift }]}>{content}</Pressable>
    : <View style={s.card}>{content}</View>;
}

function Evidence({ event, open }: { event: ActivityEvent; open: (mint: string) => void }) {
  const previous = event.pressure?.previousSellPct;
  const mint = event.mint;
  return <>
    <EventCard event={event} />
    <Text style={s.body}>{event.summary}</Text>
    {!!event.facts.length && <View>
      <Text style={s.heading}>{event.kind === 'trades' ? 'Pool trades · ' + event.window : 'Evidence'}</Text>
      {event.facts.map((fact, i) => <View key={i} style={s.fact}>
        <Text style={s.caption}>{fact.label}</Text>
        <Text style={[s.body, { textAlign: 'right', fontFamily: mono }]}>{fact.value}</Text>
      </View>)}
    </View>}
    {previous != null && <View><Text style={s.heading}>Previous hour</Text><Pressure sell={previous} /></View>}
    <Text style={s.caption}>{event.coverage}</Text>
    <Text style={s.caption}>{event.attribution} · {new Date(event.observedAt).toLocaleString()}</Text>
    {validMint(mint) && <Pressable accessibilityRole="button" style={s.link} onPress={() => open(mint)}>
      <Text style={s.action}>{(event.symbol ? event.symbol + ' · ' : '') + 'Token details and chart'}</Text>
    </Pressable>}
  </>;
}

export function ActivityEventSheet({ id, close, open }: {
  id: string; close: () => void; open: (mint: string) => void;
}) {
  const [attempt, retry] = useState(0);
  const [event, set] = useState<ActivityEvent | null>();
  useEffect(() => {
    const controller = new AbortController();
    void readEvent(id, controller.signal).catch(() => null).then(result => {
      if (!controller.signal.aborted) set(result);
    });
    return () => controller.abort();
  }, [id, attempt]);
  return <FeedSheet visible onClose={close}>
    <View style={s.detail}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={s.heading}>Market activity</Text>
        <Pressable accessibilityRole="button" style={s.link} onPress={close}><Text style={s.action}>Close</Text></Pressable>
      </View>
      {event === null ? <Pressable accessibilityRole="button" style={s.link} onPress={() => {
        set(undefined);
        retry(n => n + 1);
      }}><Text style={s.action}>Event unavailable · Retry</Text></Pressable>
        : event?.id === id ? <Evidence event={event} open={mint => { close(); open(mint); }} />
          : <Text style={s.caption}>Loading event…</Text>}
    </View>
  </FeedSheet>;
}

const s = StyleSheet.create({
  card: { backgroundColor: c.card, borderRadius: 10, paddingVertical: 13, paddingHorizontal: 14, marginTop: 10 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badge: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.ground },
  kind: { color: c.text, fontSize: 13, fontWeight: '600' },
  headline: { color: c.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.38, lineHeight: 23, marginTop: 10, marginBottom: 4 },
  caption: { color: c.textDim, fontSize: 13, lineHeight: 19, flexShrink: 1 },
  pressure: { marginTop: 13, gap: 6 },
  split: { fontFamily: mono, fontSize: 12, fontWeight: '600' },
  meter: { flexDirection: 'row', height: 8, borderRadius: 2, backgroundColor: c.down, overflow: 'hidden' },
  ticks: { ...StyleSheet.absoluteFillObject, flexDirection: 'row' },
  tick: { flex: 1, borderRightColor: c.card, borderRightWidth: 2 },
  number: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  amount: { fontFamily: mono, fontSize: 19, fontWeight: '600', letterSpacing: -0.45 },
  detail: { gap: 16, paddingBottom: 24 },
  heading: { color: c.text, fontSize: 18, fontWeight: '600' },
  body: { color: c.text, fontSize: 15, lineHeight: 22, flexShrink: 1 },
  fact: { flexDirection: 'row', gap: 8, justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderColor: c.border },
  link: { minHeight: 44, justifyContent: 'center' },
  action: { color: c.accent, fontSize: 15, fontWeight: '600' },
});
