import { useIsFocused } from '@react-navigation/native';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { AgendaDay } from './AgendaDay';
import { agendaTitle, releaseGroups, searchCalendar, shortDate, startTime, timeLabel, weekday } from './calendar-agenda';
import {
  calendarOccurrenceKey, calendarScheduledAt, peekCalendarReturn, refreshedOccurrence, restoredCalendarDay,
  saveCalendarReturn, takeCalendarReturn,
} from './calendar-occurrence';
import type { CalendarEvent } from './calendar.types';
import { CalendarEventSheet } from './components/CalendarEventSheet';
import { FeedSectionState } from './components/feed-section-state';
import { eventLocalDate, localDateKey, shiftDate } from './feed-calendar';
import { FEED_TOKENS } from './feed-design';
import { useCalendarWeek } from './use-calendar-week';

type Props = { day?: string; eventId?: string; active?: boolean };

export function CalendarAgenda({ day, eventId, active = true }: Props) {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  const enabled = active && foreground && focused;
  const [, tick] = useState(0);
  useFocusedAppStateInterval(() => tick(n => n + 1), 60_000, { enabled, runImmediately: true });
  const now = Date.now();
  const today = localDateKey(new Date(now));
  const [saved] = useState(peekCalendarReturn);
  const initial = restoredCalendarDay(saved, day && shiftDate(day, 0) === day ? day : today);
  const [start, setStart] = useState(saved?.agenda?.start ?? initial);
  const [selected, setSelected] = useState(initial);
  const [expanded, setExpanded] = useState<string[]>(saved?.agenda?.expanded ?? []);
  const [query, setQuery] = useState<string | null>(saved?.agenda?.query ?? null);
  const [sheet, setSheet] = useState<CalendarEvent | null>(null);
  const [history, setHistory] = useState(saved?.agenda?.history);
  const [withdrawn, setWithdrawn] = useState(false);
  const [pending, setPending] = useState(saved?.occurrenceId ?? eventId);
  const scroll = useRef<ScrollView>(null);
  const search = useRef<ScrollView>(null);
  const input = useRef<TextInput>(null);
  const offset = useRef(saved?.scrollY ?? 0);
  const searchY = useRef(saved?.agenda?.searchY ?? 0);
  const restoreOffset = useRef(saved?.scrollY);
  const positions = useRef<Record<string, number>>({});
  const target = useRef<string | null>(null);
  const departed = useRef(false);
  const week = useCalendarWeek(start, enabled);
  const days = Array.from({ length: 7 }, (_, index) => shiftDate(start, index));
  const later = days.filter(date => date > today).flatMap(date => week.byDay[date] ?? []);
  const nextDay = releaseGroups(later).find(group => Number.isFinite(startTime(group[0]!)));
  const source = sheet ? week.pageFor(sheet.date)?.data : undefined;
  const searching = query !== null;

  // A return can be a new screen or a retained tab under a Story. A retained
  // sheet keeps the history query and any open history rows mounted.
  useEffect(() => {
    if (!enabled) return;
    if (departed.current) {
      takeCalendarReturn();
      departed.current = false;
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !week.usable) return;
    if (pending) {
      // Reminder dates are source UTC days, sometimes outside the local month.
      const match = week.occurrence(pending);
      // A search result may be weeks away from the selected day. Do not
      // substitute a different month's occurrence of a recurring series.
      const date = saved?.agenda?.occurrenceDay ?? initial;
      if (!match && (week.loading || !week.confirmed(date))) return;
      const corrections = saved && !match ? week.events.filter(event =>
        calendarOccurrenceKey(event) === saved.occurrenceKey &&
        calendarScheduledAt(event) === saved.scheduledAt &&
        (!saved.agenda || (eventLocalDate(event) === date && event.seriesId === saved.agenda.seriesId))) : [];
      const event = match ?? (corrections.length === 1 ? corrections[0]! : null);
      setSheet(event);
      setPending(undefined);
      setWithdrawn(!event);
      if (saved) {
        takeCalendarReturn();
        scroll.current?.scrollTo({ y: saved.scrollY, animated: false });
        search.current?.scrollTo({ y: saved.agenda?.searchY ?? 0, animated: false });
      } else if (event) {
        const date = eventLocalDate(event);
        setSelected(date);
        if (!days.includes(date)) setStart(date);
        else {
          target.current = date;
          scroll.current?.scrollTo({ y: positions.current[date] ?? 0, animated: false });
        }
      }
      return;
    }
    if (!sheet || !source || week.pageFor(sheet.date)?.pending) return;
    const next = refreshedOccurrence(sheet, source);
    if (next === sheet || (!next && !week.confirmed(eventLocalDate(sheet)))) return;
    setSheet(next);
    if (!next) setWithdrawn(true);
  }, [enabled, week, pending, initial, saved, days, sheet, source]);

  function cancelLink() {
    if (pending && saved) takeCalendarReturn();
    setPending(undefined);
    setWithdrawn(false);
    restoreOffset.current = undefined;
  }
  function changeWeek(date: string) {
    cancelLink();
    setStart(date);
    setSelected(date);
    setExpanded([]);
    if (date !== start) positions.current = {};
    target.current = null;
    offset.current = 0;
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function jump(date: string) {
    cancelLink();
    setSelected(date);
    target.current = date;
    const y = positions.current[date];
    if (y != null) scroll.current?.scrollTo({ y, animated: false });
  }
  function toggle(key: string) {
    setExpanded(old => old.includes(key) ? old.filter(item => item !== key) : old.concat(key));
  }
  function open(event: CalendarEvent) {
    cancelLink();
    setHistory(undefined);
    input.current?.blur();
    setSheet(event);
  }
  function capture(expandedHistory: Record<string, boolean>) {
    if (!sheet) return;
    departed.current = true;
    saveCalendarReturn({
      selectedDay: selected, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', filters: {},
      occurrenceKey: calendarOccurrenceKey(sheet), occurrenceId: sheet.id, sourceEventId: sheet.id,
      scheduledAt: calendarScheduledAt(sheet), scrollY: offset.current,
      agenda: { start, expanded, query, searchY: searchY.current, occurrenceDay: eventLocalDate(sheet),
        history: expandedHistory, seriesId: sheet.seriesId },
    });
  }
  function close() {
    setSheet(null);
    if (searching) input.current?.focus();
  }
  const results = searching ? searchCalendar(week.events, query, now) : [];
  const notice = week.warning ? <Pressable testID="calendar-warning" accessibilityRole="button"
    onPress={week.load} style={s.control}><Text style={s.meta}>{week.warning} Tap to retry</Text></Pressable> : null;

  const withdrawal = withdrawn && <Text accessibilityLiveRegion="polite" style={s.meta}>This event is no longer on the schedule.</Text>;
  return <View style={s.root}>
    <CalendarEventSheet event={sheet} active={enabled} agenda agendaTitle={sheet ? agendaTitle(sheet) : undefined}
      fetchedAt={source?.sources.find(item => item.type === sheet?.type)?.fetchedAt}
      initialHistory={history} onClose={close} onBeforeStoryNavigation={capture} />
    {!searching && withdrawal}
    <View style={s.root} accessibilityElementsHidden={searching} importantForAccessibility={searching ? 'no-hide-descendants' : 'auto'}>
      <View style={s.header}>
        <Text accessibilityRole="header" style={[s.range, s.flex]}>{shortDate(start)} – {shortDate(days[6]!)}</Text>
        <Pressable testID="calendar-today" style={s.control} accessibilityRole="button" onPress={() => changeWeek(today)}>
          <Text style={s.today}>Today</Text>
        </Pressable>
        <Pressable testID="week-previous" style={s.control} accessibilityRole="button" accessibilityLabel="Previous week"
          onPress={() => changeWeek(shiftDate(start, -7))}><Text style={s.icon}>‹</Text></Pressable>
        <Pressable testID="week-next" style={s.control} accessibilityRole="button" accessibilityLabel="Next week"
          onPress={() => changeWeek(shiftDate(start, 7))}><Text style={s.icon}>›</Text></Pressable>
        <Pressable testID="calendar-search" style={s.control} accessibilityRole="button" accessibilityLabel="Search events"
          onPress={() => { cancelLink(); searchY.current = 0; setQuery(''); }}>
          <View style={s.lens}><View style={s.handle} /></View>
        </Pressable>
      </View>
      <View testID="calendar-week" style={s.week}>
        {days.map(date => {
          const chosen = date === selected;
          const count = week.byDay[date]?.length ?? 0;
          const label = weekday(date) + ' ' + shortDate(date) + (count || week.confirmed(date) ? ', ' + count + ' events' : '');
          return <Pressable key={date} testID={'day-' + date} accessibilityRole="button" accessibilityLabel={label}
            accessibilityState={{ selected: chosen }} style={[s.day, chosen && s.chosen]} onPress={() => jump(date)}>
            <Text style={[s.meta, chosen && s.dark]}>{weekday(date)}</Text>
            <Text style={[s.number, !count && s.quiet, chosen && s.dark]}>{Number(date.slice(-2))}</Text>
          </Pressable>;
        })}
      </View>
      {!week.usable ? week.unavailable ? <FeedSectionState title="Calendar unavailable" onRetry={week.load} />
        : <View testID="calendar-loading"><FeedSectionState title="Loading calendar" loading /></View>
        : <ScrollView testID="agenda-scroll" ref={scroll} scrollEventThrottle={32} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={week.loading} onRefresh={week.load} />}
          onScrollBeginDrag={() => { target.current = null; restoreOffset.current = undefined; }}
          onContentSizeChange={(_, height) => {
            const y = restoreOffset.current;
            if (y != null && height > y) {
              scroll.current?.scrollTo({ y, animated: false });
              if (!week.loading) restoreOffset.current = undefined;
            }
          }}
          onScroll={({ nativeEvent: { contentOffset, layoutMeasurement, contentSize } }) => {
            const y = offset.current = contentOffset.y;
            const requested = target.current;
            if (requested) {
              const top = positions.current[requested];
              const bottom = Math.max(0, contentSize.height - layoutMeasurement.height);
              if (top == null || Math.abs(y - Math.min(top, bottom)) < 2) return;
              target.current = null;
            }
            const visible = days.filter(d => (positions.current[d] ?? Infinity) <= y + 4).at(-1);
            if (visible) setSelected(visible);
          }} contentContainerStyle={s.content}>
          {!searching && notice}
          {days.map(date => <AgendaDay key={date} day={date} today={today} now={now} selected={selected === date}
            rows={week.byDay[date] ?? []} confirmed={week.confirmed(date)} nextDay={date === today && start === today ? nextDay : undefined}
            expanded={expanded} toggle={toggle} open={open} jump={jump} measure={y => {
              positions.current[date] = y;
              if (target.current === date) scroll.current?.scrollTo({ y, animated: false });
            }} />)}
          <Text style={s.source}>Backpack calendar{week.generated != null && ' as of ' + new Date(week.generated)
            .toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</Text>
        </ScrollView>}
    </View>
    {searching && <View testID="calendar-search-overlay" style={s.overlay}>
      <View style={s.header}>
        <Pressable style={s.control} accessibilityRole="button" accessibilityLabel="Back to calendar"
          onPress={() => setQuery(null)}><Text style={s.icon}>‹</Text></Pressable>
        <TextInput testID="search-input" ref={input} accessibilityLabel="Find event" autoFocus={!sheet}
          value={query} placeholder="Search CPI, Fed, earnings…" placeholderTextColor={colors.textDim}
          style={s.input} onChangeText={value => {
            searchY.current = 0;
            search.current?.scrollTo({ y: 0, animated: false });
            setQuery(value);
          }} />
      </View>
      {withdrawal}
      <ScrollView testID="search-scroll" keyboardShouldPersistTaps="handled" ref={search} contentContainerStyle={s.content}
        onScroll={e => { searchY.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={32}>
        <Text testID="search-coverage" style={s.source}>Calendar for {shortDate(week.from)} – {shortDate(week.to)}</Text>
        {notice}
        {!week.usable ? <FeedSectionState title={week.unavailable ? 'Calendar unavailable' : 'Loading calendar'}
          loading={!week.unavailable} onRetry={week.unavailable ? week.load : undefined} /> : <>
          <Text style={s.results}>{query.trim() ? results.length + ' matches' : 'Upcoming series'}</Text>
          {!results.length && <Text testID="search-empty" style={s.meta}>No matching releases in the loaded calendar</Text>}
          {results.map(event => {
            const date = eventLocalDate(event);
            const title = agendaTitle(event);
            return <Pressable key={event.id} testID={'result-' + event.id} accessibilityRole="button"
              style={s.result} onPress={() => open(event)}>
              <View style={s.flex}>
                <Text style={s.meta}>{weekday(date)} {shortDate(date)}    {timeLabel(event)}</Text>
                <Text style={s.name}>{title}</Text>
                {!title.includes(event.title) && <Text style={s.meta}>{event.title}</Text>}
              </View>
              <Text style={s.icon}>›</Text>
            </Pressable>;
          })}
        </>}
      </ScrollView>
    </View>}
  </View>;
}

const colors = FEED_TOKENS.colors;
const s = StyleSheet.create({
  root: { flex: 1 },
  overlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.screen },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, minHeight: 48 },
  flex: { flex: 1 },
  range: { color: colors.text, fontSize: 19, fontWeight: '800', letterSpacing: -0.5, paddingLeft: 10 },
  control: { alignItems: 'center', justifyContent: 'center', minWidth: 42, minHeight: 44 },
  today: { color: colors.accent, fontWeight: '600', fontSize: 15 },
  icon: { color: colors.text, fontSize: 28 },
  lens: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: colors.text, marginRight: 4 },
  handle: { width: 8, height: 2, backgroundColor: colors.text, position: 'absolute', top: 13, left: 10, transform: [{ rotate: '45deg' }] },
  week: { flexDirection: 'row', paddingHorizontal: 4, gap: 2, paddingBottom: 8, paddingTop: 4 },
  day: { flex: 1, alignItems: 'center', paddingVertical: 6, gap: 2, borderRadius: 16, minHeight: 48 },
  chosen: { backgroundColor: colors.up },
  meta: { color: colors.textDim, fontSize: 13 },
  number: { color: colors.text, fontSize: 20, fontWeight: '800' },
  quiet: { color: colors.textDim },
  dark: { color: colors.screen, fontWeight: '700' },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  source: { color: colors.textDim, fontSize: 13, marginTop: 12 },
  input: { flex: 1, backgroundColor: colors.lift, color: colors.text, minHeight: 44, paddingHorizontal: 10,
    fontSize: 16, borderRadius: 12, marginRight: 12 },
  results: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: 20, marginBottom: 8 },
  result: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 8 },
  name: { color: colors.text, fontWeight: '600', fontSize: 18, marginVertical: 3 },
});
