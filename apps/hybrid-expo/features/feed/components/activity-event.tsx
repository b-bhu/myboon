import { MarketCredit, MarketCreditGroup } from '@/components/MarketCredit';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { validMint } from '../../token-detail/state';
import type { Liquidity } from '../activity-data';
import { activityDay, activityStamp, activityTime, activityZone, clean as display, compactAmount, sameMovementSample, fact, groupedEvents,
  laterRemoval, openedPool, parseTurnover, sectorComparison, venue } from '../activity-presentation';
import { readEvent } from '../activity-timeline';
import * as feedTrace from '../feed-trace';
import { readingAlert } from '../alerts';
import { FEED_TOKENS } from '../feed-design';
import { formatFeedUsd } from '../feed-format';
import { decodeIndicator, type Indicator } from '../indicator-data';
import type { HeatmapToken } from '../token-heatmap.types';
import { ActivityContext } from './activity-context';
import { FeedSheet } from './ui/FeedSheet';

const c = FEED_TOKENS.colors;
const compactUsd = (value: number) => value >= 1000 ? compactAmount(value) : formatFeedUsd(value);
const pair = (event: ActivityEvent) => event.headline.split(' ').find(word => word.includes('/'));
const clock = (iso: string) => activityDay(iso) + ' at ' + activityTime(iso, true) + ' ' + activityZone(iso);

function localDates(value: string) {
  return display(value).replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?\b/g, iso => {
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return iso;
    // A calendar label stays on the same day. Observations follow the device time zone.
    return iso.length === 10
      ? date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
      : clock(iso);
  });
}

function Pressure({ sell }: { sell: number }) {
  const pct = Math.round(sell);
  return <View style={s.block}>
    <View style={s.row}>
      <Text style={s.body}>Buy {100 - pct}%</Text>
      <Text style={s.body}>Sell {pct}%</Text>
    </View>
    <View style={s.meter}><View style={{ width: `${100 - sell}%`, backgroundColor: c.up }} /></View>
  </View>;
}

function amount({ value, unit, signed }: ActivityEvent['metric']) {
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  const n = Math.abs(value);
  return sign + (unit === 'usd' ? compactUsd(n) : unit === 'rank' ? '#' + n : n + (unit === 'percent' ? '%' : ''));
}

function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <View style={s.block}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={[s.row, s.link]} onPress={() => setExpanded(!expanded)}>
      <Text style={s.label}>{label}</Text>
      <MaterialIcons name={expanded ? 'expand-more' : 'chevron-right'} color={c.textDim} size={20} />
    </Pressable>
    {expanded && children}
  </View>;
}

type Explore = {
  explore?: (event: ActivityEvent) => ReactNode;
  open: (mint: string) => void;
  movements?: Liquidity;
  observations?: readonly ActivityEvent[];
  tokens?: readonly HeatmapToken[];
  onExploreToken?: (mint: string) => void;
  sectorGraphic?: (latest: ActivityEvent, prior?: ActivityEvent) => ReactNode;
};

function Facts({ event, open, onExploreToken, tokens }: Pick<Explore, 'open' | 'onExploreToken' | 'tokens'> & { event: ActivityEvent }) {
  return <View style={s.block}>{event.facts.map(({ label, value, mint }, i) => {
    if (label === 'Turnover since open' && !openedPool(event)) return null;
    const address = validMint(mint) ? mint : undefined;
    const go = address && tokens?.some(token => token.address === address) && onExploreToken ? onExploreToken : open;
    const [name, ...parts] = label.split(' · ');
    const detail = parts.join(' / ');
    const content = <>
      <View style={s.grow}>
        <Text style={s.label}>{localDates(name)}</Text>
        {!!detail && <Text style={s.caption}>{detail}{address ? '  ' + address.slice(0, 5) + '…' + address.slice(-5) : ''}</Text>}
      </View>
      <Text style={s.value}>{localDates(value)}</Text>
    </>;
    return address ? <Pressable key={i} accessibilityRole="button" style={[s.row, s.link]} onPress={() => go(address)}
      accessibilityHint={go === open ? 'Open token details and chart' : 'Explore token volume'}>
      {content}<MaterialIcons name="chevron-right" size={18} color={c.up} />
    </Pressable> : <View key={i} style={s.row}>{content}</View>;
  })}</View>;
}

function SectorBreakdown({ event, samples, selected, select, sectorGraphic, ...links }: Explore & {
  event: ActivityEvent; samples: readonly ActivityEvent[]; selected?: string; select: (id: string) => void;
}) {
  const comparison = sectorComparison(samples, event);
  const latest = comparison?.latest ?? event;
  const prior = comparison?.prior;
  const change = comparison?.change;
  const rows = prior ? [prior, latest] : [latest];
  const shown = rows.find(row => row.id === selected) ?? event;
  const sectors = shown.sectors ?? [];
  const max = Math.max(0, ...sectors.map(row => row.volumeUsd));
  const lead = sectors.find(row => row.volumeUsd === max);
  return <>
    <Text style={s.caption}>{activityStamp(shown.observedAt)}</Text>
    <Text accessibilityRole="header" style={s.title}>{display(shown.headline)}</Text>
    {change && <Text style={s.body}>{change.name} turnover moved from {compactUsd(change.before)} to {compactUsd(change.after)}.</Text>}
    {prior && <Text style={s.caption}>Rolling totals can overlap. The pool sample can change.</Text>}
    {sectorGraphic?.(latest, prior) ?? <View style={s.block}>
      {sectors.map(({ name, volumeUsd }, i) => <View key={i} style={s.row}>
        <Text style={s.label}>{name}</Text>
        <View style={s.grow}><View style={[s.bar, { width: `${max ? 100 * volumeUsd / max : 0}%` }]} /></View>
        <Text style={s.value}>{compactUsd(volumeUsd)}</Text>
      </View>)}
    </View>}
    {prior && <View style={s.row}>{rows.map(row => {
      const current = shown.id === row.id;
      return <Pressable key={row.id} accessibilityRole="button" accessibilityState={{ selected: current }}
        style={[s.choice, current && s.chosen]} onPress={() => select(row.id)}>
        <Text style={[s.label, current && s.ink]}>{activityStamp(row.observedAt)}</Text>
      </Pressable>;
    })}</View>}
    {!!shown.facts.length && <Text style={s.heading}>{lead?.name ?? 'Sector'} pools by {shown.window} turnover</Text>}
    <Text style={s.body}>{display(shown.summary)}</Text>
    <Facts event={shown} {...links} />
    {links.explore?.(shown)}
    {prior ? <Source key={shown.id} event={shown} /> : <>
      <Text style={s.caption}>{localDates(shown.coverage)}</Text>
      <MarketCredit style={s.caption} sources={shown.attribution} />
    </>}
  </>;
}

function SearchComparison({ event, rows }: { event: ActivityEvent; rows: ActivityEvent[] }) {
  const values = rows.map(row => {
    const turnover = fact(row, 'Turnover · 24h');
    return { row, turnover, amount: parseTurnover(turnover), liquidity: fact(row, 'Liquidity') };
  });
  const max = Math.max(...values.map(v => v.amount ?? 0));
  const name = pair(event);
  return <>
    <Text style={s.title} accessibilityRole="header">{name
      ? name + ' ranked #' + event.metric.value + ' at ' + (rows.length === 2 ? 'both checks' : 'each check')
      : display(event.headline)}</Text>
    <Text style={s.body}>Search rank stayed the same. Compare 24h turnover on {venue(event)}.</Text>
    <View style={s.figure}>{values.map(({ row, turnover, amount, liquidity }) => {
      const selected = row.id === event.id;
      return <View key={row.id} accessible accessibilityState={{ selected }} style={s.block}>
        <View style={s.row}>
          <Text style={[s.caption, selected && s.highlight]}>{activityTime(row.observedAt)} {activityZone(row.observedAt)}</Text>
          <Text style={s.heading}>{turnover}</Text>
        </View>
        {amount != null && max > 0 && <View style={[s.bar, { width: `${100 * amount / max}%`, backgroundColor: selected ? c.up : c.textFaint }]} />}
        {parseTurnover(liquidity) != null && <Text style={s.caption}>{liquidity} in liquidity</Text>}
      </View>;
    })}</View>
    <Text style={s.body}>These rolling totals can overlap. They include buys and sells and don’t tell us which side led.</Text>
  </>;
}

function Opening({ event, timing, movements }: {
  event: ActivityEvent; timing: NonNullable<ReturnType<typeof openedPool>>; movements?: Liquidity;
}) {
  const { seconds: elapsed, turnover: volume } = timing;
  const liquidity = fact(event, 'Liquidity');
  const removal = laterRemoval(event, movements);
  return <>
    <Text accessibilityRole="header" style={s.title}>{pair(event) ? pair(event) + ' on ' + venue(event) : display(event.headline)}</Text>
    <Text style={s.body}>{volume} traded {elapsed > 0 ? 'in about ' + elapsed + (elapsed === 1 ? ' second' : ' seconds') : 'by the opening snapshot'}.</Text>
    <View style={s.figure}>
      <Milestone when={fact(event, 'Pool opened')!} label="Pool opened" />
      <Milestone when={fact(event, 'Snapshot')!} label={parseTurnover(liquidity) != null ? liquidity + ' in liquidity' : 'Turnover observed'} />
      {removal?.volumeUsd != null && <Milestone when={removal.observedAt} label={formatFeedUsd(removal.volumeUsd) + ' removed'} />}
    </View>
    <Text style={s.caption}>{removal
      ? 'This was the largest later removal in the loaded sample. These readings cannot tell us how much liquidity remains.'
      : display(event.summary)}</Text>
    {removal && movements?.coverage === 'partial' && <Text style={s.caption}>Liquidity coverage is incomplete.</Text>}
  </>;
}

function Milestone({ when, label }: { when: string; label: string }) {
  return <View style={s.block}>
    <Text style={s.caption}>{clock(when)}</Text>
    <Text style={s.heading}>{label}</Text>
  </View>;
}

function Sentiment({ event, active }: { event: ActivityEvent; active: boolean }) {
  const [reading, set] = useState<Indicator>();
  const day = event.signal.slice('sentiment_'.length);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    const feedRead = feedTrace?.startFeedRead?.('indicators', signal);
    void fetchWithTimeout(resolveApiBaseUrl() + '/market/indicators/sentiment', { signal, feedRead })
      .then(async response => {
        if (!response.ok) return;
        const raw = await response.json();
        feedRead?.parsed();
        const data = decodeIndicator('sentiment', raw);
        feedRead?.finish(!data ? 'invalid' : data.items.length ? 'success' : 'empty');
        if (!signal.aborted && data) set(data);
      }).catch(() => {
        feedRead?.finish(signal.aborted ? 'aborted' : 'invalid');
        // Keep the dated event when supplementary context is unavailable.
      });
    return () => controller.abort();
  }, [active]);
  const match = reading?.kind === 'sentiment' && !reading.stale
    ? reading.items.find(row => new Date(row.observedAt).toISOString().slice(0, 10) === day &&
      row.value === event.metric.value && row.scale === '0–100')
    : undefined;
  return <>
    <Text accessibilityRole="header" style={s.title}>{display(event.headline)}</Text>
    <Text style={s.score}>{event.metric.value} / 100</Text>
    <View style={s.meter}><View style={{ width: `${event.metric.value}%`, backgroundColor: c.up }} /></View>
    {match?.classification && <Text style={s.heading}>{match.classification} on {localDates(day)}</Text>}
    <Text style={s.body}>{display(event.summary)}</Text>
    {match && <MarketCredit style={s.caption} sources={reading?.attribution} />}
  </>;
}

function Source({ event }: { event: ActivityEvent }) {
  return <>
    <Disclosure label="Source and coverage">
      <Text style={s.caption}>{localDates(event.coverage)}</Text>
      {([['Pool address', event.pool], ['Token mint', event.mint], ['Quote mint', event.quoteMint]] as const).map(([label, address]) =>
        validMint(address) && <View style={s.block} key={label}>
          <Text style={s.caption}>{label}</Text><Text selectable style={s.label}>{address}</Text>
        </View>)}
    </Disclosure>
    <MarketCredit style={s.caption} sources={event.attribution} />
  </>;
}

function General({ event, ...links }: Explore & { event: ActivityEvent }) {
  const { kind, metric, pressure } = event;
  const title = kind === 'trades' ? 'Pool trades over ' + event.window
    : kind === 'wallets' ? 'Net trades by wallet'
    : kind === 'liquidity' ? 'Liquidity events'
    : kind === 'discovery' ? 'Pool snapshot' : 'Evidence';
  const rank = metric.unit === 'rank';
  const turnover = rank && fact(event, 'Turnover · 24h');
  return <>
    <Text accessibilityRole="header" style={s.title}>{display(event.headline)}</Text>
    <Text style={s.caption}>{rank ? 'Search interest on ' + venue(event) : display(event.subject)}</Text>
    {!!event.window && <Text style={s.caption}>{display(event.window)}</Text>}
    <View style={s.row}>
      <Text style={s.heading}>{amount(metric)}</Text>
      <Text style={s.caption}>{display(metric.label)}</Text>
      {turnover && parseTurnover(turnover) != null && <Text style={s.caption}>{turnover} in 24h turnover</Text>}
    </View>
    {pressure && <Pressure sell={100 * pressure.sellUsd / (pressure.buyUsd + pressure.sellUsd)} />}
    <Text style={s.body}>{display(event.summary)}</Text>
    {!!event.facts.length && <View style={s.block}>
      <Text style={s.heading}>{title}</Text>
      <Facts event={event} {...links} />
    </View>}
    {pressure?.previousSellPct != null && <View style={s.block}>
      <Text style={s.heading}>Previous hour</Text><Pressure sell={pressure.previousSellPct} />
    </View>}
    <Text style={s.caption}>{localDates(event.coverage)}</Text>
    <MarketCredit style={s.caption} sources={event.attribution} />
  </>;
}

function Evidence({ event, active, selected, select, observations = [], ...links }: Explore & {
  event: ActivityEvent; active: boolean; selected?: string; select: (id: string) => void;
}) {
  const { mint, symbol, metric } = event;
  const { tokens, onExploreToken, open, movements, explore } = links;
  const samples = [...observations.filter(item => item.id !== event.id), event];
  if (event.kind === 'sectors' && event.sectors?.length) {
    return <SectorBreakdown {...links} event={event} samples={samples} selected={selected} select={select} />;
  }
  const token = validMint(mint) && tokens?.find(t => t.address === mint);
  const search = event.kind === 'discovery' && metric.unit === 'rank'
    ? groupedEvents(samples).find(rows => rows.some(row => row.id === event.id)) : undefined;
  const timing = openedPool(event);
  // The event endpoint revalidates the selected ID. Never reuse the overview
  // movement sample if its pool identity no longer matches that response.
  const featured = movements && observations.find(row => row.id === event.id);
  const matchingSample = featured && sameMovementSample(featured, event) ? movements : undefined;
  const trending = event.kind === 'discovery' && metric.unit === 'usd' && fact(event, 'Trending rank') && event.window === '24h';
  const liquidity = fact(event, 'Liquidity');
  const sentiment = event.kind === 'macro' && metric.unit === 'score' && metric.value >= 0 && metric.value <= 100
    && /^sentiment_\d{4}-\d{2}-\d{2}$/.test(event.signal);
  const report = search && search.length > 1 ? <SearchComparison event={event} rows={search} />
    : timing ? <Opening event={event} timing={timing} movements={matchingSample} />
    : trending ? <>
      <Text accessibilityRole="header" style={s.title}>{display(event.headline)}</Text>
      <Text style={s.body}>Traders exchanged {compactUsd(metric.value)} in this {venue(event)} pool over 24 hours.
        {parseTurnover(liquidity) != null ? ' It held ' + liquidity + ' in liquidity at the snapshot.' : ''}</Text>
      <Text style={s.caption}>{display(event.summary)}</Text>
    </> : sentiment ? <Sentiment event={event} active={active} /> : null;
  return <>
    <Text style={s.caption}>{timing ? 'Opened ' + clock(fact(event, 'Pool opened')!) : activityStamp(event.observedAt)}</Text>
    {report ?? <General event={event} {...links} />}
    {token && onExploreToken && <Pressable accessibilityRole="button" style={[s.row, s.link]} onPress={() => onExploreToken(token.address)}>
      <Text style={s.action}>Explore {token.symbol} token volume</Text>
      <MaterialIcons name="arrow-forward" size={18} color={c.up} />
    </Pressable>}
    {explore?.(event)}
    {report && <>
      {!!event.facts.length && <Disclosure label="Event details"><Facts event={event} {...links} /></Disclosure>}
      <Source event={event} />
    </>}
    {validMint(mint) && <Pressable accessibilityRole="button" style={s.link} onPress={() => open(mint)}>
      <Text style={s.action}>{symbol && event.kind === 'trades' ? symbol + ' · Token details and chart' : 'Token details and chart'}</Text>
    </Pressable>}
    {active && <ActivityContext event={event} />}
  </>;
}

export function ActivityEventSheet({ id, active = true, expectedMint, close, onWithdrawn, inline, nested, ...links }: Explore & {
  onWithdrawn?: () => void;
  inline?: boolean; nested?: boolean;
  id: string; active?: boolean; expectedMint?: string; close: () => void;
}) {
  const [attempt, retry] = useState(0);
  const [event, set] = useState<ActivityEvent | null>();
  const [selected, select] = useState<string>();
  const [failed, fail] = useState(false);
  const withdrawn = useRef(onWithdrawn);
  useEffect(() => { withdrawn.current = onWithdrawn; }, [onWithdrawn]);
  useEffect(() => readingAlert('activity', active ? event?.id : undefined), [active, event?.id]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void readEvent(id, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!result || (expectedMint && result.mint !== expectedMint)) {
        set(null);
        withdrawn.current?.();
        return;
      }
      fail(false);
      set(result);
    }, () => {
      if (controller.signal.aborted) return;
      fail(true);
      set(old => old?.id === id && (!expectedMint || old.mint === expectedMint) ? old : null);
    });
    return () => controller.abort();
  }, [active, id, attempt, expectedMint]);
  const current = event?.id === id && (!expectedMint || event.mint === expectedMint) ? event : undefined;
  feedTrace?.useActivityTraceStatus?.(!active ? undefined : current ? 'useful'
    : failed ? 'failed' : event === null ? 'empty' : 'loading');
  const content =
    <View style={s.detail}>
      <Pressable accessibilityRole="button" style={s.back} onPress={close}>
        <MaterialIcons name="arrow-back" size={18} color={c.up} />
        <Text style={s.action}>{nested ? 'Back' : 'Close'}</Text>
      </Pressable>
      {(event === null || failed) && <Pressable accessibilityRole="button" style={s.link} onPress={() => {
        if (!current) set(undefined);
        fail(false);
        retry(n => n + 1);
      }}><Text style={s.action}>{current ? 'Couldn’t refresh. Retry' : 'Event unavailable · Retry'}</Text></Pressable>}
      {current ? <MarketCreditGroup style={s.caption}>
        <Evidence key={current.id} event={current} active={active} selected={selected} select={select} {...links} />
      </MarketCreditGroup> : event === undefined && <Text style={s.caption}>Loading event…</Text>}
    </View>;
  return inline ? content : <FeedSheet visible={active} onClose={close}>{content}</FeedSheet>;
}

const s = StyleSheet.create({
  detail: { gap: 16, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 90 },
  block: { gap: 6 },
  figure: { backgroundColor: c.screen, padding: 16, borderRadius: 20, gap: 18 },
  caption: { color: c.textDim, fontSize: 13, lineHeight: 19, flexShrink: 1 },
  title: { color: c.text, fontSize: 29, fontWeight: '800', letterSpacing: -1, lineHeight: 32 },
  score: { fontSize: 34, color: c.text, fontWeight: '800' },
  heading: { color: c.text, fontSize: 20, fontWeight: '700', flexShrink: 1 },
  highlight: { color: c.up, fontWeight: '700' },
  body: { color: c.text, fontSize: 16, lineHeight: 23, flexShrink: 1 },
  label: { color: c.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  value: { flexShrink: 1, fontWeight: '600', color: c.text, fontVariant: ['tabular-nums'], fontSize: 15 },
  bar: { height: 10, borderRadius: 6, backgroundColor: c.up },
  meter: { height: 8, borderRadius: 6, backgroundColor: c.down, overflow: 'hidden' },
  choice: { flex: 1, minWidth: 105, minHeight: 44, padding: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: c.screen },
  chosen: { backgroundColor: c.up },
  ink: { color: c.screen },
  link: { minHeight: 44, justifyContent: 'center' },
  back: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  action: { color: c.up, fontSize: 15, fontWeight: '600', flexShrink: 1 },
});
