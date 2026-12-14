import { useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { ReminderButton } from './feed-notifications';
import { ReleaseHistory } from './ReleaseHistory';
import { FeedSectionState } from './feed-section-state';
import { StyleSheet, Text, View } from 'react-native';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import {
  calendarDateLabel, eventFigures, eventLocalDate, eventLocalTime, eventMetaLabel, eventWhen, releaseSummary,
} from '../feed-calendar';
import type { CalendarEvent } from '../calendar.types';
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

interface CalendarEventSheetProps {
  event: CalendarEvent | null;
  active?: boolean;
  onClose: () => void;
}

export function CalendarEventSheet({ event, active = true, onClose }: CalendarEventSheetProps) {
  if (!event) return null;
  const key = JSON.stringify([event.id, event.entitySlug, event.date, event.seriesId]);
  return <CalendarEventSession key={key} event={event} active={active} onClose={onClose} />;
}

// Android drops the modal children on blur. Keep history and window choices
// above it until the user dismisses the sheet or selects another event.
function CalendarEventSession({ event, active, onClose }: {
  event: CalendarEvent;
  active: boolean;
  onClose: () => void;
}) {
  const focused = useIsFocused();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [, tick] = useState(0);
  useFocusedAppStateInterval(() => tick(n => n + 1), 60_000, { enabled: active && focused, runImmediately: true });
  const now = new Date();
  const time = eventLocalTime(event);
  const when = eventWhen(event, now);
  const { history, supported, failed, retry } = useHistoryState(event);
  return (
    <FeedSheet visible={active && focused} onClose={onClose}>
      <View>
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
        <ReminderButton event={event} />
        {supported && (history ? (
          <ReleaseHistory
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
      </View>
    </FeedSheet>
  );
}

const styles = StyleSheet.create({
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
