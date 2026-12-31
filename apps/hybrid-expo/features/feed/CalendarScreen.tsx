import { reconcileReminders } from './components/feed-notifications';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { fetchCalendar } from './calendar.api';
import {
  calendarOccurrenceKey, calendarScheduledAt, peekCalendarReturn, refreshedOccurrence,
  restoreCalendarOccurrence, restoredCalendarDay, saveCalendarReturn, takeCalendarReturn,
} from './calendar-occurrence';
import type { CalendarEvent, CalendarResult } from './calendar.types';
import { eventCardMeta, eventCardSummary, eventImpactPips, eventLocalDate, eventLocalTime, eventWhen, eventsByDay, isHighImpact, localDateKey, monthGrid, monthRange, shiftDate, shiftMonth } from './feed-calendar';
import { FEED_TOKENS, monoFontFamily } from './feed-design';
import { useFeedSection } from './use-feed-section';
import { FeedBox } from './components/ui/FeedBox';
import { FeedSectionState } from './components/feed-section-state';
import { CalendarEventSheet, calendarDateLabel } from './components/CalendarEventSheet';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const IMPACT_LABELS = ['', 'Low impact', 'Medium impact', 'High impact'];

/**
 * The mock's impact pips on an event card (#s-calendar .imp, #798): three
 * square boxes, the event's impact level lighting them from the left.
 */
function ImpactPips({ filled }: { filled: number }) {
  return (
    <View style={styles.pipRow} accessibilityElementsHidden>
      {Array.from({ length: 3 }, (_, index) => (
        <View key={index} style={[styles.pip, index < filled && styles.pipOn, filled === 3 && styles.pipHigh]} />
      ))}
    </View>
  );
}

/**
 * Full-screen Calendar (issue #498, markup per feed-mock.html #s-calendar,
 * DESIGN.md §7): top bar, month header with arrows, Monday-first month grid
 * with today ring / selected fill / impact dots, then the selected day's
 * event list. One month of calendar events per fetch; days and times follow
 * the device's local zone.
 */
export default function CalendarScreen({ embedded = false, active = true, day, eventId }: { day?: string; eventId?: string; embedded?: boolean; active?: boolean } = {}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const focused = useIsFocused();
  const [selectedDay, setSelectedDay] = useState(() => restoredCalendarDay(
    peekCalendarReturn(),
    day && /^\d{4}-\d\d-\d\d$/.test(day) && shiftDate(day, 0) === day ? day : localDateKey(new Date()),
  ));
  const monthDate = monthRange(selectedDay).from;
  const [sheetEvent, setSheetEvent] = useState<CalendarEvent | null>(null);
  const [withdrawn, setWithdrawn] = useState(false);
  const [pendingEventId, setPendingEventId] = useState(eventId);
  const scroll = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const sheetEventRef = useRef<CalendarEvent | null>(null);
  const awaitingReturn = useRef(!!peekCalendarReturn());
  sheetEventRef.current = sheetEvent;

  // A manual choice supersedes a reminder even if its request is still pending.
  const selectDay = useCallback((date: string) => {
    setWithdrawn(false);
    setPendingEventId(undefined);
    setSelectedDay(date);
  }, []);
  const openEvent = useCallback((event: CalendarEvent) => {
    selectDay(eventLocalDate(event));
    setSheetEvent(event);
  }, [selectDay]);
  const refreshEvent = useCallback((result: CalendarResult) => {
    if (!sheetEvent) return;
    const next = refreshedOccurrence(sheetEvent, result);
    if (next === sheetEvent) return;
    if (next) openEvent(next);
    else {
      setSheetEvent(null);
      setWithdrawn(true);
    }
  }, [openEvent, sheetEvent]);
  const captureStoryReturn = useCallback(() => {
    const current = sheetEventRef.current;
    if (!current) return;
    saveCalendarReturn({
      selectedDay,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      filters: {},
      occurrenceKey: calendarOccurrenceKey(current),
      occurrenceId: current.id,
      sourceEventId: current.id,
      scheduledAt: calendarScheduledAt(current),
      scrollY: scrollY.current,
    });
    awaitingReturn.current = true;
  }, [selectedDay]);
  const restoreStoryReturn = useCallback((events: CalendarEvent[]) => {
    if (!awaitingReturn.current) return;
    const saved = peekCalendarReturn();
    if (!saved) {
      awaitingReturn.current = false;
      return;
    }
    awaitingReturn.current = false;
    takeCalendarReturn();
    setSelectedDay(saved.selectedDay);
    const match = restoreCalendarOccurrence(events, saved);
    if (match) {
      setWithdrawn(false);
      setPendingEventId(undefined);
      setSheetEvent(match);
    }
    scroll.current?.scrollTo({ y: saved.scrollY, animated: false });
    scrollY.current = saved.scrollY;
  }, []);
  const goToDay = (date: string) => {
    selectDay(date);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const stepMonth = (delta: number) => {
    const next = shiftMonth(monthDate, delta);
    const today = localDateKey(new Date());
    goToDay(monthRange(today).from === next ? today : next);
  };

  return (
    <View style={[styles.screen, !embedded && { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      {!embedded && <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backGlyph}>‹</Text>
        </Pressable>
        <Text accessibilityRole="header" style={styles.barLabel}>Calendar</Text>
        <Pressable accessibilityRole="link" accessibilityLabel="Markets now" onPress={() => router.push('/markets-now')} style={styles.marketsLink}>
          <Text style={styles.marketsLinkLabel}>Markets →</Text>
        </Pressable>
      </View>}
      <View style={styles.monthRow}>
        <Text accessibilityRole="header" style={styles.monthLabel}>
          {calendarDateLabel(selectedDay, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}
        </Text>
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            onPress={() => stepMonth(-1)}
            style={styles.step}
          >
            <Text style={styles.stepGlyph}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Today"
            onPress={() => goToDay(localDateKey(new Date()))}
            style={styles.today}
          >
            <Text style={styles.todayLabel}>Today</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next month"
            onPress={() => stepMonth(1)}
            style={styles.step}
          >
            <Text style={styles.stepGlyph}>›</Text>
          </Pressable>
        </View>
      </View>
      {/* Each month gets a fresh section and cancels the previous month's reads. */}
      {withdrawn && <Text accessibilityLiveRegion="polite" style={styles.sourceNote}>This event is no longer on the schedule.</Text>}
      <CalendarMonth
        key={monthDate}
        monthDate={monthDate}
        selectedDay={selectedDay}
        active={active}
        focused={focused}
        awaitingReturn={awaitingReturn}
        eventId={pendingEventId}
        scroll={scroll}
        selectDay={selectDay}
        openEvent={openEvent}
        refreshEvent={refreshEvent}
        restoreStoryReturn={restoreStoryReturn}
        onScrollY={(y) => { scrollY.current = y; }}
      />
      <CalendarEventSheet event={sheetEvent} active={active} onClose={() => setSheetEvent(null)} onBeforeStoryNavigation={captureStoryReturn} />
    </View>
  );
}

function CalendarMonth({ monthDate, selectedDay, active, focused, awaitingReturn, eventId, scroll, selectDay, openEvent, refreshEvent, restoreStoryReturn, onScrollY }: {
  monthDate: string;
  selectedDay: string;
  active: boolean;
  focused: boolean;
  awaitingReturn: RefObject<boolean>;
  eventId?: string;
  scroll: RefObject<ScrollView | null>;
  selectDay: (date: string) => void;
  openEvent: (event: CalendarEvent) => void;
  refreshEvent: (result: CalendarResult) => void;
  restoreStoryReturn: (events: CalendarEvent[]) => void;
  onScrollY: (y: number) => void;
}) {
  const fetchMonth = useCallback((signal: AbortSignal) => {
    const range = monthRange(monthDate);
    // Events can shift across a local midnight, so also read the day on each
    // side. The API caps a request at 31 days, so the edge days are separate
    // best-effort requests; the month request owns status and errors.
    const before = shiftDate(range.from, -1);
    const after = shiftDate(range.to, 1);
    // Never extend the authoritative range across a failed edge read.
    // Doing so would silently cancel reminders on that day.
    const edge = (day: string) => fetchCalendar(day, day, signal).then(result =>
      result.status === 'ready' && !result.stale && !result.partial &&
      ['economic', 'earnings'].every(type => result.sources.some(source =>
        source.type === type && source.status === 'ready' && source.invalidEvents === 0)) ? result : null
    ).catch(() => null);
    return Promise.all([fetchCalendar(range.from, range.to, signal), edge(before), edge(after)])
      .then(([month, early, late]) => {
        if (month.status === 'unavailable') throw new Error('Calendar unavailable');
        const seen = new Set(month.events.map(event => event.id));
        const extra = [...(early?.events ?? []), ...(late?.events ?? [])].filter(event => !seen.has(event.id));
        return {
          ...month,
          range: { ...month.range, from: early ? before : range.from, to: late ? after : range.to },
          events: [...extra, ...month.events],
        };
      });
  }, [monthDate]);
  const section = useFeedSection(fetchMonth, active);
  useFocusedAppStateInterval(() => { void section.load(true); }, 5 * 60_000, { enabled: active });

  const { from, to } = monthRange(monthDate);
  const data = section.data;
  useEffect(() => {
    if (active && data) reconcileReminders(data);
  }, [active, data]);
  useEffect(() => {
    if (active && data) refreshEvent(data);
  }, [active, data, refreshEvent]);
  useEffect(() => {
    if (focused && active && data && awaitingReturn.current) restoreStoryReturn(data.events);
  }, [focused, active, data, awaitingReturn, restoreStoryReturn]);
  const usable = !!data;
  const missingEdge = data && ((selectedDay === from && data.range.from === from) ||
    (selectedDay === to && data.range.to === to));

  const linked = eventId ? data?.events.find(item => item.id === eventId) : undefined;
  useEffect(() => {
    if (linked && active) openEvent(linked);
  }, [active, linked, openEvent]);

  // One instant per render so the today ring and event labels agree.
  const now = new Date();
  const today = localDateKey(now);
  const grid = monthGrid(monthDate);
  const byDay = usable
    ? eventsByDay(data.events.filter((event) => {
      const day = eventLocalDate(event);
      return day >= from && day <= to;
    }))
    : {};
  const dayEvents = byDay[selectedDay] ?? [];
  const incomplete = data && (data.partial || data.status === 'partial' || missingEdge);
  const warning = section.error || data?.stale || data?.status === 'stale'
    ? 'Showing the last available schedule.'
    : incomplete ? 'Some events may be missing.' : '';

  return (
    <>
      {eventId && usable && !linked && !warning ? <Text style={styles.sourceNote}>This occurrence is unavailable.</Text> : null}
      <ScrollView
        ref={scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        scrollEventThrottle={16}
        onScroll={(event) => onScrollY(event.nativeEvent.contentOffset.y)}
        refreshControl={
          <RefreshControl
            refreshing={!!data && section.loading}
            onRefresh={() => { void section.load(); }}
            tintColor={FEED_TOKENS.colors.accent}
            colors={[FEED_TOKENS.colors.accent]}
          />
        }
      >
        <View style={styles.weekdayRow}>
          {WEEKDAYS.map((weekday, index) => (
            <Text key={`${weekday}-${index}`} style={styles.weekday}>{weekday}</Text>
          ))}
        </View>
        {grid.map((row, rowIndex) => (
          <View key={rowIndex} style={styles.gridRow}>
            {row.map((cell) => {
              // The mock's leading and trailing slots are empty (docs/design/
              // feed.html #s-calendar): only in-month days paint a bordered cell.
              if (!cell.inMonth) {
                return <View key={cell.date} style={styles.cell} />;
              }
              const events = byDay[cell.date] ?? [];
              const isSelected = cell.date === selectedDay;
              const isToday = cell.date === today;
              const isPast = cell.date < today;
              const high = events.some(isHighImpact);
              return (
                <Pressable
                  key={cell.date}
                  accessibilityRole="button"
                  accessibilityLabel={`Day ${Number(cell.date.slice(8))}, ${events.length} events`}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => selectDay(cell.date)}
                  style={styles.cell}
                >
                  <View
                    style={[
                      styles.chip,
                      isSelected && styles.chipSelected,
                      isToday && styles.chipToday,
                    ]}
                  >
                    <Text style={[styles.cellDate, isPast && !isSelected ? styles.cellDim : null]}>
                      {Number(cell.date.slice(8))}
                    </Text>
                    <View
                      style={[styles.dot, high ? styles.dotHigh : events.length ? styles.dotLow : null]}
                      accessibilityElementsHidden
                    />
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
        {section.loading && !data ? <CalendarListSkeleton /> : null}
        {section.error && !data ? (
          <FeedSectionState title="Calendar unavailable" text="Calendar could not be loaded." onRetry={() => { void section.load(); }} />
        ) : null}
        {data && warning ? (
          <Pressable accessibilityRole="button" onPress={() => { void section.load(); }} style={styles.warning}>
            <Text style={styles.sourceNote}>{warning}</Text>
            <Text style={styles.todayLabel}>Try again</Text>
          </Pressable>
        ) : null}
        {usable ? (
          <View style={styles.dayBlock}>
            <View style={styles.dayHeading}>
              <Text accessibilityRole="header" style={styles.dayTitle}>
                {calendarDateLabel(selectedDay, { weekday: 'short', day: 'numeric' })}
              </Text>
              <Text style={styles.dayMeta}>{dayEvents.length === 1 ? '1 event' : `${dayEvents.length} events`}</Text>
            </View>
            {dayEvents.length ? dayEvents.map((event) => {
              const summary = eventCardSummary(event);
              const localTime = eventLocalTime(event);
              const time = localTime === 'All day' ? 'Time unconfirmed' : localTime;
              const impact = eventImpactPips(event);
              const label = [
                event.title, calendarDateLabel(selectedDay, { weekday: 'short', day: 'numeric', month: 'long' }),
                time, eventWhen(event, now), IMPACT_LABELS[impact], eventCardMeta(event, summary),
              ].filter(Boolean).join(', ');
              return (
                <FeedBox
                  key={event.id}
                  tone="ground"
                  onPress={() => openEvent(event)}
                  accessibilityLabel={label}
                >
                  <View style={styles.eventMeta}>
                    <Text style={styles.eventTime}>{[time, summary.context].filter(Boolean).join(' · ')}</Text>
                    {impact > 0 && (
                      <View style={styles.impact}>
                        <Text style={[styles.impactText, impact === 3 && styles.highImpact]}>{IMPACT_LABELS[impact]}</Text>
                        <ImpactPips filled={impact} />
                      </View>
                    )}
                  </View>
                  <Text style={styles.eventTitle} numberOfLines={2}>{event.title}</Text>
                  {summary.figures.length > 0 && (
                    <View style={styles.comparison}>
                      {summary.figures.map(({ label: name, value }) => (
                        <View key={name} style={styles.figure}>
                          <Text style={styles.figureText}>{name}</Text>
                          <Text style={[styles.figureText, styles.figureValue]}>{value}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </FeedBox>
              );
            }) : (
              warning ? null : <FeedSectionState title="No events this day" />
            )}
          </View>
        ) : null}
      </ScrollView>
    </>
  );
}

/**
 * First-load skeleton for the Calendar events list (#797): the month grid
 * renders above while these event-card placeholders stand in for the real
 * FeedBox rows, so the screen does not jump on arrival.
 */
function CalendarListSkeleton() {
  return (
    <View style={skeletonStyles.list}>
      {[0, 1, 2].map((index) => (
        <FeedBox key={index} tone="ground">
          <View style={[skeletonStyles.line, skeletonStyles.time]} />
          <View style={[skeletonStyles.line, skeletonStyles.title]} />
          <View style={[skeletonStyles.line, skeletonStyles.context]} />
        </FeedBox>
      ))}
    </View>
  );
}

const skeletonStyles = StyleSheet.create({
  list: { gap: FEED_TOKENS.space.sm, marginTop: FEED_TOKENS.space.md },
  line: { height: 12, borderRadius: 4, backgroundColor: FEED_TOKENS.colors.border },
  time: { width: 56 },
  title: { height: 16, width: '70%' },
  context: { width: '52%' },
});

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: FEED_TOKENS.colors.screen,
  },
  bar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: FEED_TOKENS.space.lg,
  },
  backButton: {
    minHeight: 44,
    width: 32,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  backGlyph: {
    color: FEED_TOKENS.colors.text,
    fontSize: FEED_TOKENS.type.title,
  },
  barLabel: {
    color: FEED_TOKENS.colors.text,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  marketsLink: { minHeight: 44, justifyContent: 'center', paddingLeft: 12 },
  marketsLinkLabel: {
    color: FEED_TOKENS.colors.accent,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  pressed: {
    opacity: 0.76,
  },
  content: {
    paddingTop: FEED_TOKENS.space.xs,
    paddingBottom: FEED_TOKENS.space.xl,
    paddingHorizontal: FEED_TOKENS.space.lg,
    gap: FEED_TOKENS.space.md,
  },
  monthRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: FEED_TOKENS.space.lg,
    paddingVertical: FEED_TOKENS.space.xs,
    columnGap: FEED_TOKENS.space.sm,
  },
  monthLabel: {
    maxWidth: '100%',
    color: FEED_TOKENS.colors.text,
    fontSize: FEED_TOKENS.type.cardTitle,
    fontWeight: '700',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  today: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  todayLabel: {
    color: FEED_TOKENS.colors.accent,
    fontSize: FEED_TOKENS.type.secondary,
    fontWeight: '600',
  },
  step: {
    width: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepGlyph: {
    color: FEED_TOKENS.colors.textDim,
    fontSize: FEED_TOKENS.type.cardTitle,
  },
  weekdayRow: {
    flexDirection: 'row',
  },
  weekday: {
    flex: 1,
    textAlign: 'center',
    color: FEED_TOKENS.colors.textFaint,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
  },
  gridRow: {
    flexDirection: 'row',
  },
  cell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: FEED_TOKENS.space.xs,
  },
  chip: {
    position: 'relative',
    // The mock's day cell (docs/design/feed.html #s-calendar): 38 px square,
    // 1 px hairline border, 4 radius (#798).
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: FEED_TOKENS.colors.border,
    borderRadius: FEED_TOKENS.radius.chip,
  },
  chipSelected: {
    borderColor: FEED_TOKENS.colors.textDim,
    backgroundColor: FEED_TOKENS.colors.lift,
  },
  chipToday: {
    borderColor: FEED_TOKENS.colors.accent,
  },
  cellDate: {
    color: FEED_TOKENS.colors.text,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.caption,
    fontWeight: '600',
  },
  cellDim: {
    color: FEED_TOKENS.colors.textFaint,
  },
  dot: {
    position: 'absolute',
    bottom: 3,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  dotHigh: {
    backgroundColor: FEED_TOKENS.colors.accent,
  },
  dotLow: {
    backgroundColor: FEED_TOKENS.colors.textFaint,
  },
  warning: { minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sourceNote: {
    color: FEED_TOKENS.colors.textFaint,
    fontSize: FEED_TOKENS.type.caption,
    lineHeight: 17,
  },
  dayBlock: {
    gap: FEED_TOKENS.space.md,
  },
  dayHeading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: FEED_TOKENS.space.sm,
    marginTop: FEED_TOKENS.space.sm,
  },
  dayTitle: {
    color: FEED_TOKENS.colors.text,
    fontSize: FEED_TOKENS.type.section,
    fontWeight: '700',
  },
  dayMeta: {
    color: FEED_TOKENS.colors.textDim,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  eventMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: FEED_TOKENS.space.sm,
  },
  eventTime: {
    color: FEED_TOKENS.colors.textDim,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    lineHeight: 14,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  impact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: FEED_TOKENS.space.sm,
  },
  highImpact: { color: FEED_TOKENS.colors.accent },
  impactText: {
    color: FEED_TOKENS.colors.textDim,
    fontSize: FEED_TOKENS.type.caption,
  },
  pipRow: {
    flexDirection: 'row',
    gap: 3,
  },
  pip: {
    width: 6,
    height: 6,
    borderWidth: 1,
    borderColor: FEED_TOKENS.colors.textFaint,
  },
  pipHigh: {
    backgroundColor: FEED_TOKENS.colors.accent,
    borderColor: FEED_TOKENS.colors.accent,
  },
  pipOn: {
    backgroundColor: FEED_TOKENS.colors.text,
    borderColor: FEED_TOKENS.colors.text,
  },
  eventTitle: {
    color: FEED_TOKENS.colors.text,
    fontSize: FEED_TOKENS.type.cardTitle,
    lineHeight: 23,
    fontWeight: '700',
    marginTop: 4,
  },
  comparison: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: FEED_TOKENS.space.lg,
    rowGap: FEED_TOKENS.space.xs,
    marginTop: FEED_TOKENS.space.xs,
  },
  figure: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: FEED_TOKENS.space.xs,
    maxWidth: '100%',
  },
  figureText: {
    maxWidth: '100%',
    color: FEED_TOKENS.colors.textDim,
    fontSize: FEED_TOKENS.type.secondary,
    lineHeight: 20,
  },
  figureValue: {
    color: FEED_TOKENS.colors.text,
    fontWeight: '600',
  },
});
