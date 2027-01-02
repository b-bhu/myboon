import { Fragment, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { StoryItemSource } from '@myboon/shared/stories';
import type { StoryEvent } from '../feed.types';
import type { useStoryDetail } from '../use-story-detail';
import { developmentKey, storyPageSize } from '../story-timeline';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { FeedSectionState } from './feed-section-state';
import { ReportAssets } from './story-assets';

type Reader = ReturnType<typeof useStoryDetail>;

function day(value: string) {
  return new Date(value).toISOString().slice(0, 10);
}

function dateLabel(value: string) {
  const date = new Date(value);
  return date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric',
    year: date.getUTCFullYear() === new Date().getUTCFullYear() ? undefined : 'numeric' });
}

function stamp(value: string) {
  return new Date(value).toISOString().slice(11, 16) + ' UTC';
}

function Source({ source }: { source: StoryItemSource }) {
  const [failed, setFailed] = useState(false);
  const { link, measurement } = source;
  const open = async () => {
    if (!link) return;
    setFailed(false);
    try { await Linking.openURL(link); } catch { setFailed(true); }
  };
  return <View style={styles.source}>
    {measurement ? <>
      <Text selectable style={styles.value}>{measurement.value} {measurement.unit}</Text>
      <Text style={styles.caption}>{measurement.period} ending {dateLabel(measurement.through)} at {stamp(measurement.through)}</Text>
    </> : null}
    <Text style={styles.caption}>{source.publisher}  {dateLabel(source.publishedAt)}</Text>
    {link ? <Pressable accessibilityRole="link" onPress={open} style={styles.action}>
      <Text style={styles.link}>{source.label} ↗</Text>
    </Pressable> : <Text selectable style={styles.copy}>{source.label}</Text>}
    {failed ? <Text accessibilityLiveRegion="polite" style={styles.caption}>Couldn’t open this source. Tap the link to retry.</Text> : null}
  </View>;
}

function Report({ event, events, opened, toggle, onPosition }: {
  event: StoryEvent; events: StoryEvent[]; opened: boolean; toggle: () => void; onPosition: (y: number) => void;
}) {
  const [evidence, setEvidence] = useState(false);
  const { report, sources = [] } = event;
  const headline = report?.headline ?? event.originalTitle ?? event.text;
  const summary = report?.summary ?? event.text;
  return <View style={styles.card} onLayout={e => onPosition(e.nativeEvent.layout.y)}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: opened }}
      onPress={toggle} style={styles.summary}>
      <View style={styles.row}>
        <Text style={styles.time}>{stamp(event.eventAt)}</Text>
        <Text style={styles.chevron}>{opened ? '⌄' : '›'}</Text>
      </View>
      <Text style={styles.headline}>{headline}</Text>
      {opened ? <>
        {summary !== headline ? <Text style={styles.body}>{summary}</Text> : null}
        {report?.context ? <Text style={styles.body}>{report.context}</Text> : null}
        {report?.interpretation ? <Text style={styles.body}>{report.interpretation}</Text> : null}
        {report?.uncertainty ? <Text style={styles.copy}>{report.uncertainty}</Text> : null}
        {report?.whatToWatch ? <>
          <Text style={styles.heading}>What to watch</Text>
          <Text style={styles.body}>{report.whatToWatch}</Text>
        </> : null}
      </> : null}
    </Pressable>
    {opened && (sources.length || event.itemAssets?.length) ? <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: evidence }} accessibilityLabel="View evidence"
        onPress={() => setEvidence(current => !current)} style={styles.action}>
        <Text style={styles.link}>View evidence  {evidence ? '−' : '+'}</Text>
      </Pressable>
      {evidence ? <View style={styles.evidence}>
        {report && event.text !== summary ? <Text selectable style={styles.copy}>{event.text}</Text> : null}
        {sources.map((source, index) => <Source key={JSON.stringify([index, source.itemId, source.revision, source.link])}
          source={source} />)}
        <ReportAssets links={event.itemAssets} events={events} />
      </View> : null}
    </> : null}
  </View>;
}

/** An exact read may sit beyond the loaded page. Mark that gap explicitly
 * until offset paging catches up. Never pin the selection above newer items. */
export function StoryReports({ reader, itemId, scrollTo }: {
  reader: Reader; itemId?: string; scrollTo: (y: number) => void;
}) {
  const { detail, selectedEvent, selectEvent, expanded, loadEarlierMemories, loadingMore, loadMoreError, refreshing } = reader;
  const events = detail?.events ?? [];
  const detached = detail?.detachedId;
  const [requested, setRequested] = useState<number>();
  const jump = useRef(itemId?.toLowerCase());
  const pendingPage = useRef<number | undefined>(undefined);
  const count = events.length - (detached ? 1 : 0);
  const last = Math.max(0, Math.ceil(count / storyPageSize) - 1);
  const selected = selectedEvent ? events.indexOf(selectedEvent) : -1;
  const page = Math.max(0, Math.min(last, requested ?? Math.floor(selected / storyPageSize)));
  const start = page * storyPageSize;
  const visible = events.slice(start, page === last ? undefined : start + storyPageSize);
  const more = page < last || detail?.pagination.hasMore;
  const goTo = (target: number) => {
    pendingPage.current = target;
    setRequested(target);
  };
  const load = () => {
    if (page < last) return goTo(page + 1);
    // Server pages can overlap. The first unseen row may fill this page.
    goTo(Math.floor(count / storyPageSize));
    void loadEarlierMemories();
  };
  const earlier = !more ? null : loadMoreError && page === last ? (
    <FeedSectionState title="Earlier updates unavailable" onRetry={load} />
  ) : (
    <Pressable accessibilityRole="button" disabled={loadingMore || refreshing} onPress={load} style={styles.action}>
      <Text style={styles.link}>{loadingMore ? 'Loading…' : detached && page === last ? 'Load updates in between' : 'Load earlier'}</Text>
    </Pressable>
  );
  if (!events.length && !more) return <FeedSectionState title="No updates yet" />;
  return <>
    {page > 0 ? <Pressable accessibilityRole="button" onPress={() => goTo(page - 1)} style={styles.action}>
      <Text style={styles.link}>Show newer</Text>
    </Pressable> : null}
    {visible.map((event, index) => {
      const opened = selectedEvent === event && expanded;
      const date = day(event.eventAt);
      const newDay = !index || date !== day(visible[index - 1]!.eventAt);
      const total = newDay ? events.filter(item => day(item.eventAt) === date).length : 0;
      return <Fragment key={developmentKey(event)}>
        {detached && detached === event.id ? earlier : null}
        {newDay ? <View style={styles.row} onLayout={e => {
          if (index || pendingPage.current !== page) return;
          pendingPage.current = undefined;
          scrollTo(e.nativeEvent.layout.y);
        }}>
          <Text accessibilityRole="header" style={styles.heading}>{dateLabel(event.eventAt)}</Text>
          <Text style={styles.caption}>{total} {total === 1 ? 'update' : 'updates'}</Text>
        </View> : null}
        <Report key={event.revision} event={event} events={events} opened={opened} toggle={() => {
          // A new selection follows the report again, including across a
          // page boundary if a refresh adds newer reports.
          pendingPage.current = undefined;
          setRequested(undefined);
          selectEvent(event, !opened);
        }}
          onPosition={y => {
            if (jump.current === undefined || jump.current !== event.id) return;
            jump.current = undefined;
            scrollTo(y);
          }} />
      </Fragment>;
    })}
    {!detached || page < last ? earlier : null}
  </>;
}

const { type, colors, radius } = FEED_TOKENS;
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  card: { borderRadius: radius.card, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, padding: 12 },
  summary: { gap: 8, minHeight: 44 },
  heading: { color: colors.text, fontSize: type.body, fontWeight: '700', lineHeight: 21 },
  time: { fontFamily: monoFontFamily(), fontSize: type.label, color: colors.textDim, letterSpacing: 1 },
  chevron: { color: colors.textDim, fontSize: type.cardTitle, lineHeight: 18 },
  headline: { color: colors.text, fontSize: type.cardTitle, fontWeight: '700', lineHeight: 23 },
  body: { color: colors.text, fontSize: type.body, lineHeight: 21 },
  copy: { color: colors.textDim, fontSize: type.secondary, lineHeight: 20 },
  caption: { color: colors.textDim, fontSize: type.caption, lineHeight: 17 },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { color: colors.accent, fontSize: type.secondary, fontWeight: '600', lineHeight: 20 },
  evidence: { gap: 12 },
  source: { gap: 4, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  value: { fontFamily: monoFontFamily(), color: colors.text, fontSize: type.body, lineHeight: 21 },
});
