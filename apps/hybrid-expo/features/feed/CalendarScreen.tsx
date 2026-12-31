import { reconcileReminders } from './components/feed-notifications';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { fetchCalendar } from './calendar.api';
import * as feedTrace from './feed-trace';
import {
  calendarOccurrenceKey, calendarScheduledAt, peekCalendarReturn, refreshedOccurrence,
  restoredCalendarDay, saveCalendarReturn, takeCalendarReturn,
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

type CalendarProps = {
  day?: string; eventId?: string; embedded?: boolean; active?: boolean; feedV5?: boolean;
  traceSelected?: boolean; traceForeground?: boolean;
};

const readCalendarRange: typeof fetchCalendar = (...args) => {
  if (!feedTrace?.withCalendarRead) return fetchCalendar(...args);
  return feedTrace.withCalendarRead(args[0] === args[1] ? 'edge' : 'month', () => fetchCalendar(...args));
};

export default function CalendarScreen(props: CalendarProps = {}) {
  if (props.embedded && props.feedV5) {
    // Defer agenda code for standalone and legacy month screens.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { CalendarAgenda } = require('./CalendarAgenda') as typeof import('./CalendarAgenda');
    return <CalendarAgenda key={JSON.stringify([props.day, props.eventId])} {...props} />;
  }
  return <MonthScreen {...props} />;
}

/**
 * Full-screen Calendar (issue #498, markup per feed-mock.html #s-calendar,
 * DESIGN.md §7): top bar, month header with arrows, Monday-first month grid
 * with today ring / selected fill / impact dots, then the selected day's
 * event list. One month of calendar events per fetch; days and times follow
 * the device's local zone.
 */
function MonthScreen({ embedded = false, active = true, day, eventId, traceSelected = active, traceForeground = true }: CalendarProps) {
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
  const [lastEventId, setLastEventId] = useState(eventId);
  const [pendingEventId, setPendingEventId] = useState(eventId);
  if (lastEventId !== eventId) {
    setLastEventId(eventId);
    setPendingEventId(eventId);
    if (eventId && day && /^\d{4}-\d\d-\d\d$/.test(day) && shiftDate(day, 0) === day) {
      setSelectedDay(day);
    }
  }
  const scroll = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const sheetEventRef = useRef<CalendarEvent | null>(null);
  sheetEventRef.current = sheetEvent;

  // A manual choice supersedes a reminder even if its request is still pending.
  const selectDay = useCallback((date: string) => {
    setWithdrawn(false);
    setPendingEventId(undefined);
    setSelectedDay(date);
  }, []);
  const openEvent = useCallback((event: CalendarEvent, date = eventLocalDate(event)) => {
    selectDay(date);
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
  }, [selectedDay]);
  const goToDay = (date: string) => {
    if (focused && peekCalendarReturn()) takeCalendarReturn();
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
        sheetEvent={sheetEvent}
        closeEvent={() => setSheetEvent(null)}
        captureStoryReturn={captureStoryReturn}
        getScrollY={() => scrollY.current}
        eventId={pendingEventId}
        scroll={scroll}
        selectDay={selectDay}
        openEvent={openEvent}
        refreshEvent={refreshEvent}
        traceSelected={traceSelected && focused} traceForeground={traceForeground}
        onScrollY={(y) => { scrollY.current = y; }}
      />
    </View>
  );
}

function CalendarMonth({ monthDate, selectedDay: initialDay, active, focused, sheetEvent, closeEvent, captureStoryReturn, getScrollY, eventId, scroll, selectDay: onSelectDay, openEvent: onOpen, refreshEvent, onScrollY, traceSelected, traceForeground }: {
  traceSelected: boolean;
  traceForeground: boolean;
  monthDate: string;
  selectedDay: string;
  active: boolean;
  focused: boolean;
  sheetEvent: CalendarEvent | null;
  closeEvent: () => void;
  captureStoryReturn: () => void;
  getScrollY: () => number;
  eventId?: string;
  scroll: RefObject<ScrollView | null>;
  selectDay: (date: string) => void;
  openEvent: (event: CalendarEvent, selectedDay?: string) => void;
  refreshEvent: (result: CalendarResult) => void;
  onScrollY: (y: number) => void;
}) {
  const { from, to } = monthRange(monthDate);
  const [foreground, setForeground] = useState(() => AppState?.currentState !== 'background' && AppState?.currentState !== 'inactive');
  useEffect(() => {
    const subscription = AppState?.addEventListener?.('change', state => setForeground(state === 'active'));
    return () => subscription?.remove();
  }, []);
  const fetchMonth = useCallback((signal: AbortSignal) => readCalendarRange(from, to, signal), [from, to]);
  const section = useFeedSection(fetchMonth, active, { calendar: {
    monthDate, initialDay, eventId, focused, foreground,
    read: readCalendarRange, reconcile: reconcileReminders, onOpen, onSelectDay,
    sheetEvent, onClose: closeEvent, onRefresh: refreshEvent, onCapture: captureStoryReturn,
    scrollTo: (y) => {
      scroll.current?.scrollTo({ y, animated: false });
      onScrollY(y);
    },
  } });
  useFocusedAppStateInterval(() => { void section.load(true); }, 5 * 60_000, { enabled: active && foreground });
  const data = section.data;
  const usable = !!data;
  const calendar = section.calendar!;
  const { selectedDay, selectDay, openEvent, dayEvents, warning } = calendar;
  feedTrace?.useFeedTraceVisit?.({
    route: 'calendar', selected: traceSelected, foreground: foreground && traceForeground,
    loading: !usable && section.loading, failed: !usable && !!calendar.retryable,
    empty: usable && !dayEvents.length && !!calendar.empty, gridReady: usable,
  });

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
  return (
    <>
      <CalendarEventSheet event={calendar.sheetEvent} active={active} onClose={calendar.close} onBeforeStoryNavigation={() => calendar.captureStoryReturn(getScrollY())} />
      {calendar.unavailable ? <Text style={styles.sourceNote}>This occurrence is unavailable.</Text> : null}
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
        {calendar.retryable && !data ? (
          <FeedSectionState title="Calendar unavailable" text="Calendar could not be loaded." onRetry={() => { void section.load(); }} />
        ) : null}
        {data && calendar.retryable && warning ? (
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
              calendar.empty ? <FeedSectionState title="No events this day" /> : null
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
