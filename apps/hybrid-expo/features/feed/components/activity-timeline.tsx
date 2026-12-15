import { MarketCredit, MarketCreditScope, MarketCreditSummary } from '@/components/MarketCredit';
import { useRef, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ActivityEvent } from '@myboon/shared/activity-engine';
import { filters, useActivityTimeline, type Filter } from '../activity-timeline';
import { FEED_TOKENS } from '../feed-tokens';
import { EventCard } from './activity-event';

const c = FEED_TOKENS.colors;
function Filters({ kind, select }: { kind: Filter; select: (kind: Filter) => void }) {
  const [expanded, expand] = useState(false);
  const secondary = filters.indexOf(kind) >= 4;
  const option = (value: Filter) => <Pressable key={value} accessibilityRole="button"
    accessibilityState={{ selected: value === kind }} onPress={() => {
      expand(filters.indexOf(value) >= 4);
      select(value);
    }} style={[s.tab, kind === value && s.selected]}>
    <Text style={[s.label, kind === value && s.gold]}>{value[0].toUpperCase() + value.slice(1)}</Text>
  </Pressable>;
  return <View style={s.filters}>
    <View style={s.row}>
      {filters.slice(0, 4).map(option)}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel={secondary ? 'Show all activity' : 'More activity filters'}
        style={s.more} onPress={() => {
          if (secondary) select('all');
          expand(!expanded);
        }}>
        <MaterialIcons name="tune" size={18} color={expanded ? c.accent : c.textDim} />
      </Pressable>
    </View>
    {expanded && <View style={s.row}>{filters.slice(4).map(option)}</View>}
  </View>;
}

type Row = ActivityEvent | 'filters' | 'sample';
export function ActivityTimeline({ active, header, legacy, reports, onOpenEvent }: {
  active: boolean; header: ReactNode; legacy: ReactNode; reports?: Partial<Record<Filter, ReactNode>>; onOpenEvent: (id: string) => void;
}) {
  const list = useRef<FlatList<Row>>(null);
  const headerHeight = useRef(0);
  const position = useRef(0);
  const reading = useRef(false);
  const { kind, page, error, loading, select, load, pending, showPending } = useActivityTimeline(active, reading);
  function top() {
    list.current?.scrollToOffset({ offset: Math.min(position.current, headerHeight.current), animated: false });
  }
  const action = (label: string, press: () => void) => <Pressable accessibilityRole="button"
    disabled={!!loading} style={s.button} onPress={press}><Text style={[s.label, s.gold]}>{label}</Text></Pressable>;
  const more = () => { if (page?.nextCursor && !loading) void load(page.nextCursor); };
  const failed = error === 'expired' ? 'Activity changed · Reload latest'
    : error === 'more' ? 'Couldn’t load more · Retry'
    : error === 'legacy' ? 'Timeline unavailable · Retry'
    : page ? 'Couldn’t refresh · Retry' : 'Couldn’t load activity · Retry';
  return <MarketCreditScope><FlatList<Row> ref={list} contentContainerStyle={s.page}
    ListHeaderComponent={<View onLayout={e => { headerHeight.current = e.nativeEvent.layout.height; }}>
      {header}
      <MarketCreditSummary style={s.credit} />
    </View>}
    data={error === 'legacy' ? [] : [
      'filters', ...(reports?.[kind] ? ['sample' as const] : []), ...(page?.items ?? []),
    ]}
    stickyHeaderIndices={error === 'legacy' ? [] : [1]}
    keyExtractor={item => typeof item === 'string' ? (item === 'sample' ? kind + '-sample' : item) : 'event-' + item.id}
    renderItem={({ item }) => item === 'filters' ? <View style={s.sticky}>
      <Filters kind={kind} select={value => { top(); select(value); }} />
      {pending && action('Show latest activity', () => { top(); showPending(); })}
      {page?.partial && <Text style={s.meta}>Partial coverage</Text>}
    </View> : item === 'sample' ? <View style={{ marginTop: 10 }}>{reports?.[kind]}</View> : <EventCard event={item} onOpen={onOpenEvent} />}
    onScroll={e => {
      position.current = Math.max(0, e.nativeEvent.contentOffset.y);
      reading.current = position.current > headerHeight.current;
    }} scrollEventThrottle={64}
    refreshing={loading === 'refresh' && !reading.current}
    onRefresh={() => void load()}
    ListFooterComponent={<View style={s.footer}>
      {error && action(failed, () => {
        if (error === 'more') more();
        else { top(); void load(); }
      })}
      {loading && loading !== 'refresh' && <Text style={s.meta}>{loading === 'more' ? 'Loading more…' : 'Loading activity…'}</Text>}
      {error === 'legacy' && legacy}
      {page && <>
        {!page.items.length && <Text style={s.meta}>{page.partial ? 'No events in the available sample' : 'No matching events'}</Text>}
        {page.nextCursor && !error && !loading && action('Load more', more)}
        <MarketCredit style={s.meta} sources={page.items.map(item => item.attribution)}
          detail={'As of ' + new Date(page.asOf).toLocaleString()} />
      </>}
    </View>}
  /></MarketCreditScope>;
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 16, paddingBottom: 110 },
  credit: { color: c.textDim, fontSize: 12, lineHeight: 18, marginTop: 6 },
  sticky: { backgroundColor: c.screen },
  filters: { marginTop: 4, borderBottomWidth: 1, borderColor: c.border },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, flexWrap: 'wrap' },
  tab: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 5, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  selected: { borderBottomColor: c.accent },
  label: { fontWeight: '600', color: c.textDim, fontSize: 13 },
  gold: { color: c.accent },
  more: { minWidth: 36, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  footer: { marginTop: 12, gap: 12 },
  meta: { color: c.textDim, fontSize: 13, lineHeight: 20, textAlign: 'center' },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
