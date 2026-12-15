import { MarketCredit, MarketCreditGroup } from '@/components/MarketCredit';
import { readingAlert } from '../alerts';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { validMint } from '../../token-detail/state';
import { timeAgoLong } from '../feed-wallets';
import { formatFeedUsd } from '../feed-format';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { readEvent } from '../activity-timeline';
import { ActivityContext } from './activity-context';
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

function compactUsd(n: number) {
  return formatFeedUsd(n, n >= 1000).replace(/\.0([KMB])$/, '$1');
}

function amount({ value, unit, signed }: ActivityEvent['metric']) {
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  const n = Math.abs(value);
  return sign + (unit === 'usd' ? compactUsd(n) : unit === 'rank' ? '#' + n : n + (unit === 'percent' ? '%' : ''));
}

function discovery(event: ActivityEvent) {
  if (event.metric.unit === 'rank') return 'Search interest';
  if (event.facts.some(f => f.label === 'Trending rank')) return 'Trending pool';
  return event.signal.startsWith('new-') ? 'New pool' : 'Discovery';
}

function secondary(event: ActivityEvent) {
  if (event.kind !== 'discovery') return null;
  const trending = discovery(event) === 'Trending pool';
  const fact = event.facts.find(f => trending ? f.label === 'Liquidity' : f.label.startsWith('Turnover'));
  return fact && fact.value !== 'Unavailable' ? fact.value + ' ' + fact.label.toLowerCase() : null;
}

function SectorChart({ rows }: { rows: NonNullable<ActivityEvent['sectors']> }) {
  const max = rows.reduce((n, row) => Math.max(n, row.volumeUsd), 0);
  return <View style={s.chart}>
    {rows.map(({ name, volumeUsd }, i) => <View key={i} style={s.row}>
      <Text style={s.sector}>{name}</Text>
      <View style={{ flex: 1 }}>
        <View style={[s.bar, { width: max ? `${100 * (volumeUsd / max)}%` : 0,
          backgroundColor: volumeUsd === max ? c.accent : c.textDim }]} />
      </View>
      <Text style={s.total}>{compactUsd(volumeUsd)}</Text>
    </View>)}
  </View>;
}

export function EventCard({ event, onOpen }: { event: ActivityEvent; onOpen?: (id: string) => void }) {
  const { pressure, metric, kind, symbol, sectors } = event;
  const tag = kind === 'discovery' ? discovery(event) : kind[0].toUpperCase() + kind.slice(1);
  const extra = secondary(event);
  const sell = pressure && 100 * (pressure.sellUsd / (pressure.sellUsd + pressure.buyUsd));
  const direction = sell != null ? 50 - sell : metric.signed ? metric.value : 0;
  const content = <>
    <View style={s.row}>
      <View style={s.badge}>{symbol ? <Text style={s.action}>{symbol[0]}</Text>
        : <MaterialIcons name={kind === 'sectors' ? 'bar-chart' : kind === 'macro' ? 'account-balance' : 'explore'} size={17} color={c.accent} />}</View>
      <Text style={s.kind}>{tag}</Text>
      <Text style={[s.caption, { flex: 1 }]}>{timeAgoLong(event.observedAt)}</Text>
      {onOpen && <MaterialIcons name="chevron-right" color={c.textDim} size={18} />}
    </View>
    <Text style={s.headline}>{event.headline}</Text>
    <Text style={s.caption}>{[event.subject, event.window].filter(Boolean).join(' · ')}</Text>
    {sell != null && <Pressure sell={sell} />}
    {sectors?.length ? <SectorChart rows={sectors} /> : <View style={s.number}>
      <Text style={[s.amount, { color: direction < 0 ? down : direction > 0 ? c.up : c.text }]}>{amount(metric)}</Text>
      <Text style={s.caption}>{metric.label}</Text>
      {extra && <Text style={[s.caption, { marginLeft: 'auto' }]}>{extra}</Text>}
    </View>}
  </>;
  return onOpen ? <Pressable accessibilityRole="button" onPress={() => onOpen(event.id)}
    style={({ pressed }) => [s.card, pressed && { backgroundColor: c.lift }]}>{content}</Pressable>
    : <View style={s.card}>{content}</View>;
}

function localDates(value: string) {
  return value.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?\b/g, iso => {
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return iso;
    // A date without a time is a calendar label. Keep it on the same day in every timezone.
    const day = { year: 'numeric', month: 'short', day: 'numeric' } as const;
    return iso.length === 10 ? date.toLocaleDateString(undefined, { ...day, timeZone: 'UTC' })
      : date.toLocaleString(undefined, { ...day, hour: 'numeric', minute: '2-digit' });
  });
}

function evidenceTitle(event: ActivityEvent) {
  switch (event.kind) {
    case 'trades': return 'Pool trades · ' + event.window;
    case 'wallets': return 'Net trades by wallet';
    case 'liquidity': return 'Liquidity events';
    case 'discovery': return 'Pool snapshot';
    case 'sectors': return (event.sectors?.[0]?.name ?? 'Sector') + ' pools · ' + event.window + ' turnover';
    case 'macro': return 'Evidence';
  }
}

function Fact({ fact, open }: { fact: ActivityEvent['facts'][number]; open: (mint: string) => void }) {
  const { label, value, mint } = fact;
  const content = <>
    <Text style={s.caption}>{localDates(label)}</Text>
    <Text style={s.factValue}>{localDates(value)}</Text>
  </>;
  if (!validMint(mint)) return <View style={s.fact}>{content}</View>;
  return <Pressable accessibilityRole="button" accessibilityHint="Open token details and chart"
    style={s.fact} onPress={() => open(mint)}>
    {content}<MaterialIcons name="chevron-right" size={18} color={c.accent} />
  </Pressable>;
}

type Explore = { explore?: (event: ActivityEvent) => ReactNode };

function Evidence({ event, active, open, explore }: Explore & { event: ActivityEvent; active: boolean; open: (mint: string) => void }) {
  const previous = event.pressure?.previousSellPct;
  const mint = event.mint;
  return <>
    <EventCard event={event} />
    <Text style={s.body}>{event.summary}</Text>
    {explore?.(event)}
    {!!event.facts.length && <View>
      <Text style={s.heading}>{evidenceTitle(event)}</Text>
      {event.facts.map((fact, i) => <Fact key={i} fact={fact} open={open} />)}
    </View>}
    {previous != null && <View><Text style={s.heading}>Previous hour</Text><Pressure sell={previous} /></View>}
    <Text style={s.caption}>{localDates(event.coverage)}</Text>
    <MarketCredit style={s.caption} sources={event.attribution} detail={new Date(event.observedAt).toLocaleString()} />
    {active && <ActivityContext event={event} />}
    {validMint(mint) && <Pressable accessibilityRole="button" style={s.link} onPress={() => open(mint)}>
      <Text style={s.action}>{(event.symbol ? event.symbol + ' · ' : '') + 'Token details and chart'}</Text>
    </Pressable>}
  </>;
}

export function ActivityEventSheet({ id, active = true, expectedMint, close, open, explore, onWithdrawn }: Explore & {
  onWithdrawn?: () => void;
  id: string; active?: boolean; expectedMint?: string; close: () => void; open: (mint: string) => void;
}) {
  const [attempt, retry] = useState(0);
  const [event, set] = useState<ActivityEvent | null>();
  useEffect(() => readingAlert('activity', active ? event?.id : undefined), [active, event?.id]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void readEvent(id, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (onWithdrawn && (!result || (expectedMint && result.mint !== expectedMint))) {
        onWithdrawn();
        return;
      }
      set(expectedMint && result?.mint !== expectedMint ? null : result);
    }, () => { if (!controller.signal.aborted) set(null); });
    return () => controller.abort();
  }, [active, id, attempt, expectedMint, onWithdrawn]);
  return <FeedSheet visible={active} onClose={close}>
    <View style={s.detail}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={s.heading}>Market activity</Text>
        <Pressable accessibilityRole="button" style={s.link} onPress={close}><Text style={s.action}>Close</Text></Pressable>
      </View>
      {event === null ? <Pressable accessibilityRole="button" style={s.link} onPress={() => {
        set(undefined);
        retry(n => n + 1);
      }}><Text style={s.action}>Event unavailable · Retry</Text></Pressable>
        : event?.id === id ? <MarketCreditGroup style={s.caption}>
            <Evidence explore={explore} event={event} active={active} open={open} />
          </MarketCreditGroup>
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
  chart: { marginTop: 14, gap: 8 },
  sector: { width: 76, fontSize: 12, color: c.text },
  bar: { height: 7, borderRadius: 2 },
  total: { minWidth: 48, textAlign: 'right', fontFamily: mono, fontSize: 13, color: c.text },
  factValue: { flexShrink: 1, fontFamily: mono, color: c.text, textAlign: 'right', fontSize: 13 },
  fact: { minHeight: 44, alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: 1, borderColor: c.border },
  link: { minHeight: 44, justifyContent: 'center' },
  action: { color: c.accent, fontSize: 15, fontWeight: '600' },
});
