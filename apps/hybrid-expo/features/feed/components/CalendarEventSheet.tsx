import { useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { ReminderButton } from './feed-notifications';
import { ReleaseHistory } from './ReleaseHistory';
import { FeedSectionState } from './feed-section-state';
import { StyleSheet, Text, View } from 'react-native';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import {
  calendarDateLabel, eventFigures, eventLocalDate, eventLocalTime, eventMetaLabel, eventWhen,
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
  // One instant per render so the countdown and table agree.
  const now = new Date();
  const { history, supported, failed, retry } = useHistoryState(event);
  return (
    <FeedSheet visible={active && focused} onClose={onClose}>
      <View>
        <Text accessibilityRole="header" style={styles.meta}>
          {eventMetaLabel(event)}
        </Text>
        <Text style={styles.title}>{event.title}</Text>
        <Text style={styles.when}>
          {calendarDateLabel(eventLocalDate(event), { weekday: 'short', day: 'numeric', month: 'short' })}
          {' · '}
          {eventLocalTime(event)}
          {' · '}
          {eventWhen(event, now)}
        </Text>
        <View style={styles.figures}>
          {eventFigures(event).map((figure) => (
            <View key={figure.label} style={styles.figureBox}>
              <Text style={styles.figureLabel}>{figure.label}</Text>
              <Text style={styles.figureValue}>{figure.value}</Text>
            </View>
          ))}
        </View>
        <ReminderButton event={event} />
        {supported ? failed ? <FeedSectionState title="Release history unavailable" onRetry={retry} />
          : !history ? <FeedSectionState loading title="Previous releases" />
          : <ReleaseHistory
              history={history}
              now={now.getTime()}
              expanded={expanded}
              onExpandedChange={(id, open) => setExpanded(previous => ({ ...previous, [id]: open }))}
            /> : null}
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
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginTop: FEED_TOKENS.space.xs,
  },
  figures: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: FEED_TOKENS.space.sm,
    marginTop: FEED_TOKENS.space.md,
  },
  figureBox: {
    flexBasis: '46%',
    flexGrow: 1,
    borderWidth: 1,
    borderColor: FEED_TOKENS.colors.border,
    borderRadius: FEED_TOKENS.radius.card,
    backgroundColor: FEED_TOKENS.colors.card,
    padding: FEED_TOKENS.space.md,
    gap: FEED_TOKENS.space.xs,
  },
  figureLabel: {
    color: FEED_TOKENS.colors.textFaint,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  figureValue: {
    color: FEED_TOKENS.colors.text,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.cardTitle,
    fontWeight: '700',
  },
});
