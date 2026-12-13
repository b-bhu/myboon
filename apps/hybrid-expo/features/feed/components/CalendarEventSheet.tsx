import { ReminderButton } from './feed-notifications';
import { useRouter } from 'expo-router';
import { storyHref } from '../feed-stories';
import { FeedSectionState } from './feed-section-state';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CalendarHistoryResponse } from '@myboon/shared/calendar';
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

/** One-figure summary line, e.g. 'Est 4.25%' / 'EPS est $5.25'. Empty when absent. */
export function eventFigureSummary(event: CalendarEvent): string {
  const figure = eventFigures(event)[0];
  if (!figure || figure.value === '—') return '';
  return `${figure.label === 'Consensus' ? 'Est' : figure.label} ${figure.value}`;
}

interface CalendarEventSheetProps {
  event: CalendarEvent | null;
  onClose: () => void;
}

export function CalendarEventSheet({ event, onClose }: CalendarEventSheetProps) {
  // One instant per render so the countdown and table agree.
  const now = new Date();
  const { history, supported, failed, retry } = useHistoryState(event);
  return (
    <FeedSheet visible={event !== null} onClose={onClose}>
      {event ? (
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
          <ReminderButton key={event.id} event={event} />
          {supported ? failed ? <FeedSectionState title="Release history unavailable" onRetry={retry} />
            : !history ? <FeedSectionState loading title="Previous occurrences" />
            : <ReleaseHistory history={history} /> : null}
        </View>
      ) : null}
    </FeedSheet>
  );
}

function ReleaseHistory({ history }: { history: CalendarHistoryResponse }) {
  const router = useRouter();
  return <View style={styles.reaction}>
    <Text style={styles.reactionHeading}>Previous occurrences</Text>
    {!history.releases.length ? <Text style={styles.when}>No earlier releases</Text> : null}
    {history.releases.map(row => {
      const figure = (value: number | null) => Number.isFinite(value) ? String(value) + (row.unit ?? '') : '—';
      const reactions = Array.isArray(row.reactions) ? row.reactions.filter(item =>
        item?.instrument && item.currency === 'USD' && ['spot', 'perpetual'].includes(item.kind) && item.attribution &&
        Number.isFinite(item.changePct) && Date.parse(item.to) <= Date.now() &&
        Date.parse(item.to) - Date.parse(item.from) === 86400000) : [];
      return <View key={row.date + row.title} style={styles.figureBox}>
        <Text style={styles.figureValue}>{row.date} {row.period}</Text>
        <Text style={styles.meta}>Actual {figure(row.actual)}{row.estimate != null ? ' · Forecast ' + figure(row.estimate)
          : row.previous != null ? ' · Previous ' + figure(row.previous) : ''}</Text>
        {row.storySlug ? <Pressable accessibilityRole="link" onPress={() => router.push(storyHref(row.storySlug!))}>
          <Text style={styles.sourceLinkLabel}>Related story  ›</Text>
        </Pressable> : null}
        {row.updateId ? <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/feed', params: { updateId: row.updateId } })}>
          <Text style={styles.sourceLinkLabel}>Latest update  ›</Text>
        </Pressable> : null}
        {reactions.map(item => <View key={item.instrument + item.kind}>
          <Text style={styles.meta}>{item.instrument} · {item.kind} · USD · {item.changePct}%</Text>
          <Text style={styles.when}>{item.from} – {item.to}</Text>
          <Text style={{ color: FEED_TOKENS.colors.textDim }}>{item.attribution}</Text>
        </View>)}
      </View>;
    })}
  </View>;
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
  reaction: {
    marginTop: FEED_TOKENS.space.xl,
    gap: FEED_TOKENS.space.sm,
  },
  reactionHeading: {
    color: FEED_TOKENS.colors.text,
    fontFamily: monoFontFamily(),
    fontSize: FEED_TOKENS.type.label,
    fontWeight: '600',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  sourceLinkLabel: {
    color: FEED_TOKENS.colors.accent,
    fontSize: FEED_TOKENS.type.caption,
    fontWeight: '700',
  },
});
