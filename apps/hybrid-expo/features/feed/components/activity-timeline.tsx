import { MarketCredit, MarketCreditScope, MarketCreditSummary } from '@/components/MarketCredit';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ActivityEvent, ActivityPage } from '@myboon/shared/activity-engine';
import { filters, useActivityTimeline, type Filter } from '../activity-timeline';
import * as feedTrace from '../feed-trace';
import { activityDay, activityTime, activityZone, activityStamp, clean, compactAmount, fact, feedCopy, groupedEvents,
  laterRemoval, openedPool, poolName, sectorComparison, venue } from '../activity-presentation';
import type { Liquidity } from '../activity-data';
import { FEED_TOKENS } from '../feed-tokens';

const c = FEED_TOKENS.colors;
const mint = '#5CE3C0';
const previous = '#5798AF';

export function SectorChart({latest, prior}: {latest: ActivityEvent; prior?: ActivityEvent}) {
  const { fontScale } = useWindowDimensions();
  const values = (latest.sectors ?? []).map(row => ({
    ...row, before: row.categoryId ? prior?.sectors?.find(p => p.categoryId === row.categoryId)?.volumeUsd : undefined,
  }));
  const max = Math.max(1, ...values.flatMap(row => [row.volumeUsd, row.before ?? 0]));
  const bar = (value: number, colour: string) => <View style={[s.bar, {height: 64 * value / max, backgroundColor: colour}]} />;
  const datesDiffer = prior && activityDay(prior.observedAt) !== activityDay(latest.observedAt);
  const key = (e: ActivityEvent, colour: string) => <View style={s.key}>
    <View style={[s.swatch, {backgroundColor: colour}]} />
    <Text style={s.meta}>{datesDiffer ? activityStamp(e.observedAt) : activityTime(e.observedAt) + ' ' + activityZone(e.observedAt)}</Text>
  </View>;
  return <View style={s.graph}>
    <View style={s.keys}>{prior && key(prior, previous)}{key(latest, mint)}</View>
    <View style={s.columns}>{values.map((row, i) =>
      <View key={row.categoryId ?? i} style={[s.column, {flexBasis: Math.min(155, 80 * fontScale)}]}>
        <View style={s.bars}>{row.before != null && bar(row.before, previous)}{bar(row.volumeUsd, mint)}</View>
        <Text style={s.sector}>{row.name}</Text>
        <View style={s.amounts}>
          {row.before != null && <Text style={s.meta}>{compactAmount(row.before)}</Text>}
          <Text style={s.value}>{compactAmount(row.volumeUsd)}</Text>
        </View>
      </View>)}</View>
  </View>;
}

function Lead({comparison, open}: {
  comparison: NonNullable<ReturnType<typeof sectorComparison>>;
  open: (id: string) => void;
}) {
  const { latest, prior, change } = comparison;
  const leader = [...latest.sectors!].sort((a,b) => b.volumeUsd - a.volumeUsd)[0];
  const move = change && Math.abs(change.pct);
  const percent = move && (move < 0.1 ? '<0.1' : move.toFixed(move < 1 ? 1 : 0));
  return <Pressable accessibilityRole="button" onPress={() => open(latest.id)} style={s.lead}>
    <Text style={s.display}>{change
      ? <>{change.name} turnover {change.pct > 0 ? 'rose' : 'fell'} <Text style={s.em}>{percent}%</Text></>
      : <>{leader.name} led with <Text style={s.em}>{compactAmount(leader.volumeUsd)}</Text></>}</Text>
    <Text style={s.body}>{change ? leader.name + ' led ' : ''}{latest.window} turnover in the latest sample. {clean(latest.subject)}</Text>
    <SectorChart latest={latest} prior={prior} />
    <Text style={[s.action, s.center]}>{prior ? 'Compare sectors and see ' + leader.name + ' pools' : 'See sector details'} →</Text>
  </Pressable>;
}

type Featured = { event: ActivityEvent; sample?: Liquidity };
function Highlights({featured, trending, open}: {
  featured?: Featured; trending?: ActivityEvent; open: (id: string) => void;
}) {
  const {fontScale, width} = useWindowDimensions();
  const opened = featured && openedPool(featured.event);
  const removal = featured && laterRemoval(featured.event, featured.sample);
  if (!opened && !trending) return null;
  const roomy = width / fontScale >= 310;
  return <View style={[s.picks, !roomy && s.stacked]}>
    {featured && opened && <Pressable style={[s.pick, s.opening]} accessibilityRole="button" onPress={() => open(featured.event.id)}>
      <Text style={s.value}>New pool ›</Text>
      <Text style={s.pair}>{poolName(featured.event)}</Text>
      <Text style={s.copy}><Text style={s.bold}>{opened.turnover}</Text> traded {opened.seconds
        ? 'in about ' + opened.seconds + (opened.seconds === 1 ? ' second.' : ' seconds.') : 'by the opening snapshot.'}</Text>
      {removal && <Text style={s.copy}>{compactAmount(removal.volumeUsd!)} removed {activityDay(removal.observedAt) === activityDay(featured.event.observedAt)
        ? 'at ' + activityTime(removal.observedAt) + ' ' + activityZone(removal.observedAt) : activityStamp(removal.observedAt)}.</Text>}
    </Pressable>}
    {trending && <Pressable style={s.pick} accessibilityRole="button" onPress={() => open(trending.id)}>
      <Text style={s.value}>Trending {fact(trending, 'Trending rank')} ›</Text>
      <Text style={s.pair}>{poolName(trending)}</Text>
      <Text style={s.copy}><Text style={s.bold}>{compactAmount(trending.metric.value)}</Text> traded over {trending.window} on {venue(trending)}.</Text>
      {fact(trending, 'Liquidity') && fact(trending, 'Liquidity') !== 'Unavailable' &&
        <Text style={s.copy}>{fact(trending, 'Liquidity')} in pool liquidity.</Text>}
    </Pressable>}
  </View>;
}

function Overview({page, jump, open, featured, volume}: {
  page?: ActivityPage; jump: () => void; open: (id: string) => void; featured?: Featured; volume: ReactNode;
}) {
  const comparison = page && sectorComparison(page.items);
  const trending = page?.items.find(e => e.kind === 'discovery' && e.metric.unit === 'usd' &&
    e.window === '24h' && /^#\d+$/.test(fact(e, 'Trending rank') ?? '') && /turnover/i.test(e.metric.label));
  feedTrace?.useActivityTraceStatus?.(comparison || trending || (featured && openedPool(featured.event)) ? 'useful' : undefined);
  return <View style={s.overview}>
    <View style={s.row}>
      <Text style={s.title}>Solana</Text>
      {page && <Text style={[s.meta, s.grow]}>{activityStamp(page.asOf)}</Text>}
      <Pressable accessibilityRole="button" onPress={jump} style={s.button}><Text style={s.action}>Feed ↓</Text></Pressable>
    </View>
    {page?.partial && <Text style={s.meta}>Partial overview</Text>}
    {comparison && <Lead comparison={comparison} open={open} />}
    <Highlights featured={featured} trending={trending} open={open} />
    {volume}
  </View>;
}

function Reading({events, open}: {events: ActivityEvent[]; open: (id: string) => void}) {
  const latest = events[events.length - 1];
  const {title, context, label} = feedCopy(latest);
  const grouped = events.length > 1;
  const pressure = latest.pressure;
  const sell = pressure && Math.round(100 * pressure.sellUsd / (pressure.buyUsd + pressure.sellUsd));
  const offsetChange = events.some(e => activityZone(e.observedAt) !== activityZone(latest.observedAt));
  const clock = (e: ActivityEvent) => activityTime(e.observedAt) + (offsetChange ? ' ' + activityZone(e.observedAt) : '');
  return <View style={s.reading}>
    <Pressable accessibilityRole="button" accessibilityLabel={grouped ? title + ', latest at ' + activityStamp(latest.observedAt) : undefined}
      style={s.headline} onPress={() => open(latest.id)}>
      <Text style={[s.title, s.padEnd]}>{title}</Text>
      <MaterialIcons name="chevron-right" style={s.chevron} size={18} color={c.textDim} />
      <View style={s.row}>
        <Text style={[s.meta, s.grow]}>{grouped ? label : context}</Text>
        {!grouped && <Text style={s.time}>{clock(latest)}</Text>}
      </View>
      {sell != null && <View style={s.row}>
        <Text style={s.meta}>Buy {100 - sell}%</Text><Text style={s.meta}>Sell {sell}%</Text>
      </View>}
    </Pressable>
    {grouped && <View style={s.readings}>{events.map((event, index) => {
      const {amount} = feedCopy(event);
      return <Pressable key={event.id} style={s.readingTarget} accessibilityRole="button"
        accessibilityLabel={[title, label, amount, activityStamp(event.observedAt)].join(', ')}
        onPress={() => open(event.id)}>
        {events.length === 2 && index === 1 && <Text style={s.meta}>→</Text>}
        <Text style={[s.time, latest.id === event.id && s.em]}>{clock(event)}</Text>
        <Text style={s.money}>{amount}</Text>
      </Pressable>;
    })}</View>}
  </View>;
}

type Group = { events: ActivityEvent[]; date?: string };
type Row = Group | 'bar' | 'reports';

export function ActivityTimeline({ active, header, legacy, reports, onOpenEvent, inDetail, volume, featured, onSamples }: {
  active: boolean; header: ReactNode; legacy: ReactNode; reports?: Partial<Record<Filter, ReactNode>>; onOpenEvent: (id: string) => void;
  inDetail: boolean; volume: ReactNode; featured?: Featured;
  onSamples: (overview?: ActivityPage, page?: ActivityPage) => void;
}) {
  const list = useRef<FlatList<Row>>(null);
  const headerHeight = useRef(0);
  const position = useRef(0);
  const reading = useRef(false);
  const detail = useRef(inDetail);
  const [expanded, expand] = useState(false);
  useEffect(() => { detail.current = inDetail; }, [inDetail]);
  const { kind, page, overview, error, loading, select, load, pending, showPending } = useActivityTimeline(active, reading, detail);
  useEffect(() => { onSamples(overview, page); }, [onSamples, overview, page]);
  const groups = useMemo(() => {
    let day = '';
    return groupedEvents(page?.items ?? []).map(events => {
      const iso = events[events.length - 1].observedAt;
      const next = activityDay(iso) + ' ' + activityZone(iso);
      const date = next === day ? undefined : next;
      day = next;
      return {events, date};
    });
  }, [page]);
  function toFeed(jump = false) {
    const offset = jump ? headerHeight.current : Math.min(position.current, headerHeight.current);
    list.current?.scrollToOffset({ offset, animated: false });
  }
  const action = (label: string, press: () => void) => <Pressable accessibilityRole="button"
    disabled={!!loading} style={s.button} onPress={press}><Text style={s.action}>{label}</Text></Pressable>;
  const more = () => { if (page?.nextCursor && !loading) void load(page.nextCursor); };
  const refreshFailed = page && error === 'retry';
  const failed = error === 'expired' ? 'Activity changed · Reload latest'
    : error === 'more' ? 'Couldn’t load more · Retry'
    : error === 'legacy' ? 'Timeline unavailable · Retry'
    : page ? 'Couldn’t refresh · Retry' : 'Couldn’t load activity · Retry';
  const fallback = error === 'legacy';
  feedTrace?.useActivityTraceStatus?.(!active || inDetail ? undefined
    : !fallback && groups.length ? 'useful' : loading ? 'loading' : error ? 'failed' : page ? 'empty' : 'loading');
  const report = kind === 'macro' ? header : reports?.[kind];
  const options = expanded ? filters : !page && !overview ? filters.slice(0,4) : [];
  return <MarketCreditScope><FlatList<Row> ref={list} contentContainerStyle={s.page}
    ListHeaderComponent={<View onLayout={e => { headerHeight.current = e.nativeEvent.layout.height; }}>
      <Overview page={overview} jump={() => toFeed(true)} open={onOpenEvent} featured={featured} volume={volume} />
    </View>}
    data={fallback ? [] : ['bar', ...(report ? ['reports' as const] : []), ...groups]}
    stickyHeaderIndices={fallback ? [] : [1]}
    keyExtractor={item => typeof item === 'string' ? (item === 'reports' ? kind + '-reports' : item) : item.events[item.events.length - 1].id}
    renderItem={({ item }) => item === 'bar' ? <View style={s.sticky}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={[s.heading, s.grow]}>{kind === 'all' ? 'Activity feed' : 'Activity: ' + kind}</Text>
        {action(loading === 'refresh' ? 'Refreshing…' : refreshFailed ? 'Retry' : 'Refresh', () => void load())}
        <Pressable accessibilityRole="button" accessibilityLabel="More activity filters" accessibilityState={{ expanded }}
          onPress={() => expand(!expanded)} style={s.more}>
          <MaterialIcons name="more-horiz" size={24} color={mint} />
        </Pressable>
      </View>
      {options.length > 0 && <View style={s.filters}>{options.map(value => <Pressable key={value} accessibilityRole="button"
        accessibilityState={{ selected: value === kind }} onPress={() => { toFeed(); select(value); }} style={s.button}>
        <Text style={[s.filter, value === kind && s.em]}>{value[0].toUpperCase() + value.slice(1)}</Text>
      </Pressable>)}</View>}
      {page && <Text style={s.meta}>{refreshFailed ? 'Refresh unavailable. ' : ''}
        {page.partial ? 'Partial coverage as of ' : refreshFailed ? 'Showing ' : 'Updated '}{activityStamp(page.asOf)}</Text>}
      {pending && action('Show latest activity', () => { toFeed(); showPending(); })}
    </View> : item === 'reports' ? <View style={s.report}>{report}</View>
      : <View style={s.group}>
        {!!item.date && <Text style={s.day}>{item.date}</Text>}
        <Reading events={item.events} open={onOpenEvent} />
      </View>}
    onScroll={e => {
      position.current = Math.max(0, e.nativeEvent.contentOffset.y);
      reading.current = position.current > 0;
    }} scrollEventThrottle={64}
    refreshing={loading === 'refresh' && !reading.current}
    onRefresh={() => void load()}
    ListFooterComponent={<View style={s.footer}>
      {error && !refreshFailed && action(failed, () => {
        if (error === 'more') more();
        else { toFeed(); void load(undefined, false, error === 'expired'); }
      })}
      {loading && loading !== 'refresh' && <Text style={s.meta}>{loading === 'more' ? 'Loading more…' : 'Loading activity…'}</Text>}
      {fallback && <>{header}{legacy}</>}
      {page && <>
        {!page.items.length && <Text style={s.meta}>{page.partial ? 'No events in the available sample' : 'No matching events'}</Text>}
        {page.nextCursor && !error && !loading && action('Load more', more)}
        <MarketCredit style={s.meta} sources={page.items.map(item => item.attribution)} />
      </>}
      <MarketCreditSummary style={s.meta} />
    </View>}
  /></MarketCreditScope>;
}

const s = StyleSheet.create({
  page: { paddingBottom: 110, backgroundColor: c.ground },
  overview: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 8, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grow: { flex: 1 },
  button: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  lead: { gap: 10, paddingVertical: 6 },
  display: { fontWeight: '800', fontSize: 30, letterSpacing: -1, color: c.text },
  body: { fontSize: 16, color: c.text },
  em: { color: mint },
  center: { textAlign: 'center' },
  graph: { gap: 8, marginTop: 6 },
  keys: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, flexWrap: 'wrap' },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  columns: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  column: { flexGrow: 1, alignItems: 'center', gap: 3 },
  bars: { width: '100%', height: 65, borderBottomWidth: 1, borderColor: c.border, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 4 },
  bar: { width: '23%', borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  sector: { color: c.text, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  amounts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 5 },
  value: { color: mint, fontSize: 14, fontWeight: '600' },
  picks: { flexDirection: 'row', gap: 8, marginHorizontal: -8 },
  stacked: { flexDirection: 'column' },
  pick: { flexGrow: 1, flexBasis: '45%', borderRadius: 18, backgroundColor: c.screen, padding: 14, gap: 5 },
  opening: { backgroundColor: c.lift },
  pair: { fontSize: 21, fontWeight: '800', color: c.text, marginBottom: 5 },
  copy: { fontSize: 15, color: c.text },
  bold: { fontWeight: '700' },
  sticky: { backgroundColor: c.screen, paddingHorizontal: 16, paddingVertical: 8, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14 },
  filter: { fontSize: 15, color: c.textDim },
  action: { fontSize: 15, color: mint, fontWeight: '600' },
  more: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  group: { backgroundColor: c.screen, paddingHorizontal: 16 },
  report: { backgroundColor: c.screen, padding: 16 },
  day: { fontWeight: '600', fontSize: 14, color: mint, marginTop: 14, marginBottom: 6 },
  title: { fontWeight: '700', fontSize: 17, color: c.text, flexShrink: 1 },
  heading: { fontWeight: '800', fontSize: 23, letterSpacing: -0.5, color: c.text },
  reading: { paddingVertical: 10, gap: 3 },
  headline: { minHeight: 44, gap: 4, justifyContent: 'center' },
  padEnd: { paddingRight: 22 },
  chevron: { position: 'absolute', top: 1, right: 0 },
  readings: { flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
  readingTarget: { flexGrow: 1, minHeight: 44, minWidth: 118, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  money: { fontSize: 16, color: c.text, fontWeight: '700' },
  meta: { color: c.textDim, fontSize: 13, flexShrink: 1 },
  time: { color: c.textDim, fontSize: 13, fontVariant: ['tabular-nums'] },
  footer: { backgroundColor: c.screen, padding: 16, gap: 12 },
});
