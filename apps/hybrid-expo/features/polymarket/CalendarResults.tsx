import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, findNodeHandle, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { semantic, tokens } from '@/theme';
import {
  agenda, calendarPage, calendarSources, historical,
  type CalendarBlock, type CalendarCriteria, type CalendarPage, type CalendarSource,
} from './catalog/calendar';
import { milestones } from './catalog/marketFinder';
import type { PolymarketInspectionTarget } from './polymarket.navigation';

export { shortcuts } from './catalog/calendar';

type Slice = CalendarPage & {
  anchor: number;
  pending?: boolean;
  failure?: 'page' | 'refresh';
  depth: number;
};
type Snapshot = Partial<Record<CalendarSource, Slice>>;
type Props = {
  criteria: CalendarCriteria;
  onInspect: (target: PolymarketInspectionTarget) => void;
  clear: () => void;
};
const name = (source: CalendarSource) => source === 'event' ? 'event times' : source === 'close' ? 'trading closes'
  : source === 'archive' ? 'historical closes'
  : source === 'search' ? 'calendar search' : source === 'catalog' ? 'market schedules' : source.replaceAll('-', ' ');
const utcDay = (at: number | null) => at === null ? 'Unscheduled' : new Date(at).toUTCString().slice(0, 16);
const time = (at: number) => new Date(at).toISOString().slice(11, 16) + ' UTC';

function Action({ label, press }: { label: string; press: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press} style={s.control}>
    <Text style={s.link}>{label}</Text>
  </Pressable>;
}

/** The finder remounts on applied criteria changes. A failed source keeps
 * its own cursor and rows. A successful refresh replays expanded pages. */
export function CalendarResults({ criteria, onInspect, clear }: Props) {
  const [query] = useState(criteria);
  const sources = useMemo(() => calendarSources(query), [query]);
  const [now, setNow] = useState(Date.now);
  const rolling = query.finder.window === '48h' || query.finder.window === 'week';
  const [anchor, setAnchor] = useState(Date.now);
  const [pages, setPages] = useState<Snapshot>({});
  const [expanded, setExpanded] = useState<string[]>([]);
  const requests = useRef(new Map<CalendarSource, AbortController>());
  const snapshot = useRef<Snapshot>({});
  const list = useRef<FlatList<CalendarBlock>>(null);
  const offset = useRef(0);
  const invoker = useRef<View | null>(null);
  useFocusedAppStateInterval(() => setNow(Date.now()), 10_000, { runImmediately: true });
  // A rolling window moves at both ends, even within the same UTC day.
  // Refresh the actual SDK walk on foreground and while left open.
  useFocusedAppStateInterval(() => setAnchor(Date.now()), 300_000, { enabled: rolling, runImmediately: true });
  useFocusEffect(useCallback(() => {
    if (invoker.current) requestAnimationFrame(() => {
      list.current?.scrollToOffset({ offset: offset.current, animated: false });
      const node = findNodeHandle(invoker.current);
      if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
      invoker.current = null;
    });
  }, []));

  const read = useCallback(async (source: CalendarSource, append = false) => {
    requests.current.get(source)?.abort();
    const request = new AbortController();
    requests.current.set(source, request);
    const previous = snapshot.current[source];
    const prior = append ? previous : undefined;
    const anchor = prior?.anchor ?? Date.now();
    const patch = (slice: Slice) => {
      if (request.signal.aborted) return;
      snapshot.current = { ...snapshot.current, [source]: slice };
      setPages(snapshot.current);
    };
    const last = previous ?? { groups: [], anchor, depth: 1 };
    patch({ ...last, pending: true });
    try {
      const groups = [...prior?.groups ?? []];
      let cursor = prior?.cursor;
      let depth = prior?.depth ?? 0;
      let limited = prior?.limited ?? false;
      do {
        const page = await calendarPage(source, query, anchor, cursor, request.signal);
        if (request.signal.aborted) return;
        groups.push(...page.groups);
        cursor = page.cursor;
        limited ||= !!page.limited;
        depth++;
      } while (cursor && !append && depth < last.depth);
      patch({ groups, cursor, limited, anchor, depth });
    } catch {
      patch({ ...last, pending: false, failure: append ? 'page' : 'refresh' });
    }
  }, [query]);
  const refresh = useCallback(() => { for (const source of sources) void read(source); }, [read, sources]);
  const day = rolling ? anchor : query.finder.window === 'dates' ? null : utcDay(now);
  useEffect(() => {
    const pending = requests.current;
    const timer = setTimeout(refresh, query.text ? 250 : 0);
    return () => {
      clearTimeout(timer);
      pending.forEach(controller => controller.abort());
      pending.clear();
    };
  }, [day, query, refresh]);

  const data = Object.values(pages).sort((a, b) => a.anchor - b.anchor);
  const blocks = agenda(data.flatMap(page => page.groups), query, now);
  const headings = new Set(blocks.filter((block, i) => !i || utcDay(block.at) !== utcDay(blocks[i - 1].at)));
  const pending = data.length < sources.length || data.some(page => page.pending);
  const failures = sources.filter(source => pages[source]?.failure);
  const more = sources.filter(source => pages[source]?.cursor && !pages[source]?.failure);
  const stale = !!failures.length || data.some(page => now - page.anchor >= 60_000);
  const limited = data.some(page => page.limited);
  return (
    <FlatList ref={list} data={blocks} style={s.list} keyExtractor={block => block.id}
      keyboardShouldPersistTaps="handled" scrollEventThrottle={100}
      onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; }}
      ListHeaderComponent={<>
        <Text style={s.note}>{query.finder.window === 'releases' ? 'Scheduled releases' : milestones[query.milestone]} in UTC</Text>
        {query.milestone === 'result' && <Text style={s.note}>Polymarket hasn’t supplied an expected result time.</Text>}
        {stale && !!blocks.length && <Text accessibilityLiveRegion="polite" style={s.note}>Schedule may be out of date.</Text>}
        {more.length > 0 && <Text style={s.note}>Showing the schedule from loaded pages.</Text>}
        {limited && <Text style={s.note}>Some market schedules are unavailable.</Text>}
        {failures.map(source => <Action key={source} label={'Retry ' + name(source)}
          press={() => void read(source, pages[source]?.failure === 'page')} />)}
      </>}
      renderItem={({ item }) => {
        const header = headings.has(item);
        const multi = item.lines.length > 1;
        const show = !multi || expanded.includes(item.id);
        const title = item.clock === 'event' && item.lines.every(line => line.release) ? 'Release'
          : item.clock ? milestones[item.clock] : 'Time unavailable';
        return <View key={item.id} style={s.block}>
          {header && <Text accessibilityRole="header" style={s.day}>{utcDay(item.at)}</Text>}
          <Pressable disabled={!multi} accessibilityRole={multi ? 'button' : undefined}
            accessibilityLabel={multi ? 'View markets for ' + item.title + ' ' + timeOrUnknown(item.at) : undefined}
            accessibilityState={multi ? { expanded: show } : undefined}
            onPress={() => setExpanded(old => show ? old.filter(value => value !== item.id) : [...old, item.id])}>
            <Text style={s.note}>{item.at != null ? time(item.at) + '   ' : ''}{title}</Text>
            <Text style={s.title}>{item.title}</Text>
            {multi && <Text style={s.link}>{show ? 'Show less' : 'View ' + item.lines.length + ' markets'}</Text>}
          </Pressable>
          {show && item.lines.map(line => {
            const expired = historical(line, now);
            const state = line.status === 'Settled' ? 'Settled' : expired ? 'Closed'
              : stale && line.status === 'Live' ? 'Status unavailable' : line.status;
            return <View key={line.id} style={s.line}>
              {(multi || item.title !== line.label) && <Text style={s.body}>{line.label}</Text>}
              <Text style={s.note}>{state}{expired ? '   Read only' : ''}</Text>
              {item.clock !== 'event' && Number.isFinite(line.eventTime) &&
                <Text style={s.note}>Event time   {new Date(line.eventTime).toUTCString().replace('GMT', 'UTC')}</Text>}
              {item.clock !== 'close' && Number.isFinite(line.closeTime) &&
                <Text style={s.note}>Trading close   {new Date(line.closeTime).toUTCString().replace('GMT', 'UTC')}</Text>}
              <View style={s.row}>
                {line.choices.map(({ target, label, probability, quote }, i) =>
                  <Pressable key={target?.assetId ?? i} accessibilityRole="button"
                    disabled={!target} accessibilityState={{ disabled: !target }} style={s.control}
                    accessibilityLabel={'Inspect ' + line.label + ', ' + label}
                    onPress={event => {
                      if (!target) return;
                      invoker.current = event.currentTarget as View;
                      onInspect(target);
                    }}>
                    <Text style={target ? s.link : s.note}>{label}{!target ? ' unavailable'
                      : !stale && !expired && probability != null ? ' ' + Number((probability * 100).toFixed(2)) + '%' : ''}</Text>
                    {quote && !stale && !expired && <Text style={s.note}>{quote.depth} shares at {Number((quote.ask * 100).toFixed(5))}¢</Text>}
                  </Pressable>)}
              </View>
            </View>;
          })}
        </View>;
      }}
      ListFooterComponent={<>
        {pending ? <ActivityIndicator accessibilityLabel="Loading calendar" color={tokens.colors.accent} /> : <>
          {!failures.length && !blocks.length && <>
            <Text style={s.note}>{more.length || limited ? 'No matching times on this page.' : 'No matching times.'}</Text>
            <Action label="Clear search and filters" press={clear} />
          </>}
          {stale && !failures.length && <Action label="Refresh calendar" press={refresh} />}
          {more.length > 0 && <Action label="Show more markets" press={() => more.forEach(source => void read(source, true))} />}
        </>}
      </>}
    />
  );
}

function timeOrUnknown(at: number | null) {
  return at === null ? 'Unscheduled' : utcDay(at) + ' ' + time(at);
}

const s = StyleSheet.create({
  list: { flexShrink: 1 },
  block: { gap: 6, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
  line: { gap: 4, paddingTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  control: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 4 },
  note: { fontSize: 13, color: semantic.text.dim },
  link: { fontSize: 14, color: semantic.text.accentDim, fontWeight: '600' },
  day: { fontSize: 16, fontWeight: '700', color: semantic.text.accentDim, paddingBottom: 4 },
  title: { fontSize: 16, fontWeight: '600', color: semantic.text.primary },
  body: { fontSize: 14, color: semantic.text.primary },
});
