import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { ReminderButton } from './feed-notifications';
import { ReleaseHistory } from './ReleaseHistory';
import { FeedSectionState } from './feed-section-state';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import {
  calendarDateLabel, eventFigures, eventLocalDate, eventLocalTime, eventMetaLabel, eventWhen, releaseSummary,
} from '../feed-calendar';
import type { CalendarEvent, CalendarStoryTarget } from '../calendar.types';
import { storyHref } from '../feed-stories';
import { fetchStoryItemResponse, StoryRequestError } from '../stories.api';
import { useHistoryState } from '../use-calendar-history';
import { FeedSheet } from './ui/FeedSheet';

// The sheet keeps re-exporting the date label: the slide, screen and Home card
// import it from here. The implementation moved to feed-calendar.ts (#704).
export { calendarDateLabel };

/**
 * View-level date/time glue shared by the calendar surfaces (slide, sheet,
 * screen). All days and times follow the device's local zone; no zone label.
 */

/** Lead with the reported figure when available, otherwise the estimate. */
export function eventFigureSummary(event: CalendarEvent): string {
  const figure = eventFigures(event)[0];
  if (!figure || figure.value === '—') return '';
  return `${figure.label === 'Consensus' ? 'Est' : figure.label} ${figure.value}`;
}

function AgendaFacts({ event, agendaTitle }: { event: CalendarEvent; agendaTitle?: string }) {
  const day = calendarDateLabel(eventLocalDate(event), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const time = eventLocalTime(event);
  const figures = eventFigures(event).filter(f => f.value !== '—');
  const title = agendaTitle?.trim() || event.title;
  return <>
    <Text style={styles.when}>{day}    {time === 'All day' ? 'Time unconfirmed' : time}</Text>
    <Text accessibilityRole="header" style={styles.agendaTitle}>{title}</Text>
    {event.type === 'earnings' && !title.includes(event.symbol) && <Text style={styles.when}>{event.symbol}</Text>}
    {event.title.trim() && !title.includes(event.title) ? <Text style={styles.when}>{event.title}</Text> : null}
    {!!figures.length && <View style={[styles.figures, styles.facts]}>
      {figures.map(({ label, value }) => (
        <View accessible key={label} style={styles.cell}>
          <Text style={styles.figureLabel}>{label === 'Consensus' ? 'Forecast' : label}</Text>
          <Text style={[styles.figureValue, styles.factValue]}>{value}</Text>
        </View>
      ))}
    </View>}
  </>;
}

function EventFigures({ event }: { event: CalendarEvent }) {
  const figures = eventFigures(event);
  // Keep each earnings comparison directly below its own pair, even when revenue leads.
  const groups = event.type === 'economic' ? [{
    figures, comparison: releaseSummary(event).comparison,
  }] : [figures.slice(0, 2), figures.slice(2)].map(pair => {
    const eps = pair[0].label.startsWith('EPS');
    return {
      figures: pair,
      comparison: releaseSummary({
        unit: eps ? 'EPS (USD)' : 'Revenue (USD)', previous: null,
        actual: eps ? event.epsActual : event.revenueActual,
        estimate: eps ? event.epsEstimated : event.revenueEstimated,
      }).comparison,
    };
  });
  return groups.map(group => group.figures.every(f => f.value === '—') ? null : (
    <View key={group.figures[0].label} style={styles.figureBox}>
      <View style={styles.figures}>
        {group.figures.map(({ label, value }) => (
          <View accessible key={label} style={styles.cell}>
            <Text style={styles.figureLabel}>{label === 'Consensus' ? 'Forecast' : label}</Text>
            <Text style={styles.figureValue}>{value}</Text>
          </View>
        ))}
      </View>
      {group.comparison ? <Text style={styles.comparison}>{group.comparison}</Text> : null}
    </View>
  ));
}

function itemGone(error: unknown): boolean {
  return error instanceof StoryRequestError
    ? error.status === 404 || error.status === 410
    : typeof error === 'object' && error !== null && 'status' in error
      && ((error as { status: unknown }).status === 404 || (error as { status: unknown }).status === 410);
}

function RelatedStory({ target, onBeforeNavigate }: {
  target: CalendarStoryTarget;
  onBeforeNavigate?: () => void;
}) {
  const router = useRouter();
  const pending = useRef<AbortController | null>(null);
  const opened = useRef(false);
  const focused = useIsFocused();
  useEffect(() => {
    if (focused) opened.current = false;
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [focused]);
  const [gone, setGone] = useState(false);
  const [retry, setRetry] = useState(false);

  const open = async () => {
    if (pending.current || opened.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setGone(false);
    setRetry(false);
    try {
      if (target.itemId) {
        await fetchStoryItemResponse(target.storySlug, target.entityId, target.itemId, controller.signal);
        if (controller.signal.aborted) return;
      }
      opened.current = true;
      onBeforeNavigate?.();
      router.push(storyHref(target.storySlug, null, target.itemId));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (target.itemId && itemGone(error)) setGone(true);
      else setRetry(true);
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  };

  return (
    <View style={styles.related}>
      <Pressable accessibilityRole="link" onPress={() => open()} style={styles.relatedLink}>
        <Text style={styles.relatedLabel}>Related story</Text>
      </Pressable>
      {gone ? <Text accessibilityLiveRegion="polite" style={styles.relatedNote}>This update is unavailable</Text> : null}
      {retry ? <FeedSectionState title="Related story unavailable" onRetry={() => open()} /> : null}
    </View>
  );
}

interface CalendarEventSheetProps {
  event: CalendarEvent | null;
  agenda?: boolean;
  agendaTitle?: string;
  fetchedAt?: string | null;
  active?: boolean;
  onClose: () => void;
  initialHistory?: Record<string, boolean>;
  onBeforeStoryNavigation?: (expanded: Record<string, boolean>) => void;
}

export function CalendarEventSheet({ event, active = true, ...props }: CalendarEventSheetProps) {
  if (!event) return null;
  const key = JSON.stringify([event.id, event.entitySlug, event.date, event.seriesId]);
  return <CalendarEventSession key={key} event={event} active={active} {...props} />;
}

// Android drops the modal children on blur. Keep history and window choices
// above it until the user dismisses the sheet or selects another event.
function CalendarEventSession({ event, active, agenda, agendaTitle, fetchedAt, initialHistory, onClose, onBeforeStoryNavigation }:
  CalendarEventSheetProps & { event: CalendarEvent; active: boolean }) {
  const focused = useIsFocused();
  const [expanded, setExpanded] = useState<Record<string, boolean>>(initialHistory ?? {});
  const [, tick] = useState(0);
  useFocusedAppStateInterval(() => tick(n => n + 1), 60_000, { enabled: active && focused, runImmediately: true });
  const now = new Date();
  const time = eventLocalTime(event);
  const when = eventWhen(event, now);
  const { history, supported, failed, retry } = useHistoryState(event);
  return (
    <FeedSheet visible={active && focused} onClose={onClose}>
      <View>
        {agenda ? <AgendaFacts event={event} agendaTitle={agendaTitle} /> : <>
        <Text style={styles.meta}>
          {eventMetaLabel(event)}
        </Text>
        <Text accessibilityRole="header" style={styles.title}>{event.title}</Text>
        <Text style={styles.when}>
          {calendarDateLabel(eventLocalDate(event), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
          {' · '}
          {time === 'All day' ? 'Time unconfirmed' : time}
          {when ? ' · ' + when : ''}
        </Text>
        <EventFigures event={event} />
        </>}
        <ReminderButton event={event} />
        {supported && (history ? (
          <ReleaseHistory
            agenda={agenda}
            history={history}
            now={now.getTime()}
            expanded={expanded}
            onExpandedChange={(id, open) => setExpanded(previous => ({ ...previous, [id]: open }))}
          />
        ) : (
          <View style={styles.status}>
            {failed ? <FeedSectionState title="Release history unavailable" onRetry={retry} />
              : <FeedSectionState loading title="Previous releases" />}
          </View>
        ))}
        {event.storyTarget ? <RelatedStory key={JSON.stringify(event.storyTarget)} target={event.storyTarget} onBeforeNavigate={() => onBeforeStoryNavigation?.(expanded)} /> : null}
        {agenda && <Text style={[styles.when, styles.status]}>
          Backpack calendar{fetchedAt && Number.isFinite(Date.parse(fetchedAt))
            ? ' as of ' + new Date(fetchedAt).toLocaleString(undefined, {
              day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
            }) : ''}
        </Text>}
      </View>
    </FeedSheet>
  );
}

const styles = StyleSheet.create({
  agendaTitle: {
    color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.title,
    letterSpacing: -0.8, fontWeight: '700', marginTop: FEED_TOKENS.space.sm,
  },
  facts: { marginTop: FEED_TOKENS.space.lg, marginBottom: FEED_TOKENS.space.sm, rowGap: FEED_TOKENS.space.md },
  factValue: { fontSize: FEED_TOKENS.type.section, letterSpacing: -0.4 },
  meta: {
    color: FEED_TOKENS.colors.text,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: FEED_TOKENS.space.sm,
  },
  title: {
    color: FEED_TOKENS.colors.text,
    fontSize: FEED_TOKENS.type.section,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  when: {
    color: FEED_TOKENS.colors.textDim,
    fontSize: FEED_TOKENS.type.secondary,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
    marginTop: FEED_TOKENS.space.xs,
  },
  figures: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: FEED_TOKENS.space.sm,
  },
  status: { marginTop: FEED_TOKENS.space.lg },
  related: { marginTop: FEED_TOKENS.space.lg, gap: FEED_TOKENS.space.sm },
  relatedLink: { minHeight: 44, justifyContent: 'center' },
  relatedLabel: { color: FEED_TOKENS.colors.accent, fontSize: FEED_TOKENS.type.secondary, fontWeight: '600' },
  relatedNote: { color: FEED_TOKENS.colors.textDim, fontSize: FEED_TOKENS.type.caption, lineHeight: 17 },
  cell: { flexBasis: '29%', flexGrow: 1, minWidth: 80, gap: FEED_TOKENS.space.xs },
  comparison: { color: FEED_TOKENS.colors.text, fontSize: FEED_TOKENS.type.secondary },
  figureBox: {
    marginTop: FEED_TOKENS.space.md,
    borderWidth: 1,
    borderColor: FEED_TOKENS.colors.border,
    borderRadius: FEED_TOKENS.radius.card,
    backgroundColor: FEED_TOKENS.colors.card,
    padding: FEED_TOKENS.space.md,
    gap: FEED_TOKENS.space.sm,
  },
  figureLabel: {
    color: FEED_TOKENS.colors.textDim,
    fontSize: FEED_TOKENS.type.caption,
  },
  figureValue: {
    color: FEED_TOKENS.colors.text,
    fontVariant: ['tabular-nums'],
    fontSize: FEED_TOKENS.type.cardTitle,
    fontWeight: '700',
  },
});
