import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { tokens } from '@/theme';
import { Control, Questions, Rail, s, useCivicFeed, type FeedProps } from './CivicFeed';
import { civicEvents, countryByCode } from './catalog/civic';
import {
  readWorldStory, relatedStories, scopedStories, topics, worldAgenda, worldCountries, worldSorts,
  worldStories, worldTabs, worldTag, type WorldStory, type WorldView,
} from './catalog/worldStories';
import { BrowseRows, type BrowseRow } from './PolymarketBrowseShell';
import { WorldMap } from './WorldMap';
import { atlas } from './catalog/worldMap';

type Props = Pick<FeedProps, 'session' | 'bottom' | 'remember' | 'following'>;
type Open = (id: string) => void;

function context(story: WorldStory) {
  return [story.countries.map(c => c.name).join(', '), ...story.topics.slice(0, 2)].filter(Boolean).join('   ');
}

function Refresh({ loading, failed, retry }: { loading: boolean; failed: boolean; retry: () => void }) {
  return loading ? <ActivityIndicator color={tokens.colors.accent} accessibilityLabel="Loading World" />
    : failed ? <Control label="Couldn’t load World. Retry" press={retry} /> : null;
}

function Story({ id, now, session, bottom, remember, open, stories }: Props & {
  id: string; now: number; open: Open; stories: WorldStory[];
}) {
  const [attempt, retry] = useState(0);
  const [read, setRead] = useState<{
    status: 'loading' | 'ready' | 'failed'; story?: WorldStory | null; at?: number;
  }>({ status: 'loading' });
  // This screen is keyed by the exact story ID. A return from a question
  // checks that event directly, even if it has left the active feed.
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    setRead(previous => ({ ...previous, status: 'loading' }));
    void readWorldStory(id, controller.signal).then(story => {
      if (!controller.signal.aborted) setRead({ status: 'ready', story, at: Date.now() });
    }).catch(() => {
      if (!controller.signal.aborted) setRead(previous => ({ ...previous, status: 'failed' }));
    });
    return () => controller.abort();
  }, [id, attempt]));
  const loading = read.status === 'loading';
  const failed = read.status === 'failed';
  const stale = read.status !== 'ready' || now - (read.at ?? 0) > 90_000;
  const refresh = () => retry(n => n + 1);
  const selected = read.story === undefined ? stories.find(item => item.event.id === id)
    : read.story && worldStories(civicEvents([read.story.event], Math.max(now, read.at ?? 0)))[0];
  const trail = session.state.world?.trail ?? [];
  const rows: BrowseRow[] = [{ id: 'return', content: <View style={s.block}>
    <Control label={'Back to ' + (trail.length > 1 ? 'previous story' : session.state.world?.tab ?? 'Overview')}
      press={session.back} />
    <Refresh loading={loading} failed={failed} retry={refresh} />
    {selected && stale && <Text style={s.meta} accessibilityLiveRegion="polite">Showing last available questions.</Text>}
    {!failed && !loading && (!selected || stale) && <>
      {!selected && <Text style={s.meta}>This story has no available questions.</Text>}
      <Control label="Refresh story" press={refresh} />
    </>}
  </View> }];
  if (selected) {
    const memberships = selected.countries.map(c => c.name).join(', ');
    if (memberships) rows.push({ id: 'countries', content: <View style={s.control}><Text style={s.meta}>{memberships}</Text></View> });
    rows.push({ id, content: <Questions item={selected} remember={remember} stale={stale} /> });
    const related = relatedStories(selected, stories).filter(({ story }) =>
      !trail.some(previous => previous.id === story.event.id));
    if (related.length) rows.push({ id: 'related', content: <View style={s.block}>
      <Text accessibilityRole="header" style={s.title}>Related stories</Text>
      {related.map(({ story, basis }) =>
        <Pressable key={story.event.id} accessibilityRole="button" accessibilityLabel={'Open story ' + story.group.title}
          onPress={() => open(story.event.id)} style={s.control}>
          <Text style={s.action}>{story.group.title}</Text>
          <Text style={s.meta}>{basis}</Text>
        </Pressable>)}
    </View> });
  }
  return <BrowseRows rows={rows} session={session} bottom={bottom} onRefresh={refresh} refreshing={loading && !!selected} />;
}

export function WorldHub(props: Props) {
  const { session, bottom, remember } = props;
  const feed = useCivicFeed(worldTag);
  const stories = worldStories(feed.events);
  const { state, update } = session;
  const view = state.world ?? {};
  const { tab = 'Overview', sort = 'Most active', topic, region, country, trail = [] } = view;
  const change = (patch: WorldView) => update({
    world: { ...view, ...patch }, anchorId: null, anchorIndex: 0, anchorOffset: 0, scrollY: 0,
  });
  const open = (id: string) => {
    const { anchorId, anchorIndex, anchorOffset, scrollY } = state;
    change({ trail: [...trail, { id, origin: { anchorId, anchorIndex, anchorOffset, scrollY } }] });
  };
  const id = trail.at(-1)?.id;
  if (id) return <Story key={id} {...props} id={id} now={feed.now} stories={stories} open={open} />;

  const map = tab === 'Map' ? atlas(stories, view) : undefined;
  const scoped = map?.stories ?? scopedStories(stories, view);
  const schedule = tab === 'Calendar';
  const selected = country && countryByCode(country);
  const filters = [selected && selected.name, region, topic].filter(Boolean).join('   ');
  const clear = () => change({ country: undefined, region: undefined, topic: undefined, map: undefined, query: undefined });
  const rows: BrowseRow[] = [{ id: 'world', content: <Rail items={worldTabs} selected={tab} label="World views"
    choose={name => change({ tab: worldTabs.find(t => t === name), query: undefined })} /> }];

  if (map) {
    rows.push({ id: 'map', content: <WorldMap model={map} view={view} change={change}
      partial={!!feed.page?.cursor || !!feed.page?.limited || feed.loading} stale={!!feed.page && feed.stale}
      loading={feed.loading || !!feed.failure} /> });
  } else if (tab === 'Regions') {
    const regions = [...new Set(stories.flatMap(row => row.countries.map(c => c.region)))];
    if (region && !regions.includes(region)) regions.push(region);
    const countries = worldCountries(scopedStories(stories, { topic }), region);
    rows.push({ id: 'regions', content: <>
      <Rail items={['All regions', ...regions.sort()]} selected={region ?? 'All regions'} label="Regions"
        choose={name => change({ region: regions.find(r => r === name), country: undefined, map: undefined })} />
      <View style={s.block}>
        <Text style={s.label} accessibilityRole="header">{selected ? selected.name : 'Countries in loaded stories'}</Text>
        {!!country && <Control label="All countries" press={() => change({ country: undefined })} />}
        {!countries.length && !feed.loading && !feed.failure && <Text style={s.meta}>No verified country in this selection.</Text>}
        {!country && countries.map(({ country: c, stories: ids }) => <Pressable key={c.code} style={[s.row, s.control]}
          accessibilityRole="button" accessibilityLabel={c.name}
          accessibilityValue={{ text: ids.size + (ids.size === 1 ? ' story' : ' stories') }}
          onPress={() => change({ country: c.code })}>
          <Text style={[s.action, s.flex]}>{c.name}</Text>
          <Text style={s.meta}>{ids.size} {ids.size === 1 ? 'story' : 'stories'}</Text>
        </Pressable>)}
      </View>
    </> });
  } else if (tab === 'Topics') {
    const available = topics.filter(t => t === topic || stories.some(item => item.topics.includes(t)));
    rows.push({ id: 'topics', content: <Rail label="World topics" items={['All topics', ...available]}
      selected={topic ?? 'All topics'} choose={name => change({ topic: topics.find(t => t === name) })} /> });
  }

  rows.push({ id: 'scope', content: <>
    <View style={s.block}>
      <Text accessibilityRole="header" style={s.title}>{schedule ? 'Next milestones in UTC'
        : map && !map.list && !selected ? 'Stories in view' : 'World stories'}</Text>
      {props.following}
      {!!filters && <View style={s.row}>
        <Text style={[s.meta, s.flex]}>{filters}</Text><Control label="Clear filters" press={clear} />
      </View>}
      {feed.stale && feed.page && <Text style={s.meta} accessibilityLiveRegion="polite">
        Market data is stale. Refresh to see current chances.
      </Text>}
    </View>
    {!schedule && <Rail label="Sort stories" items={worldSorts} selected={sort}
      choose={name => change({ sort: worldSorts.find(s => s === name) })} />}
  </> });
  const visible = schedule ? worldAgenda(scoped, feed.now) : scoped.map(story => ({ story, milestone: null }));
  for (const { story, milestone } of visible) {
    const item = schedule ? story : { ...story, group: { ...story.group, lines: story.group.lines.slice(0, 1) } };
    rows.push({ id: story.group.id, content: <>
      {milestone && <Text style={[s.label, s.control]}>
        {milestone.kind === 'event' ? 'Event starts' : 'Trading closes'}   {new Date(milestone.time).toUTCString()}
      </Text>}
      <Questions item={item} remember={remember} stale={feed.stale}
        story={{ open: () => open(story.event.id), context: context(story) }} />
    </> });
  }
  rows.push({ id: 'more', content: <View style={s.block}>
    <Refresh loading={feed.loading} failed={!!feed.failure} retry={feed.retry} />
    {!feed.loading && !feed.failure && <>
      {!visible.length && <>
        <Text style={s.meta}>{schedule ? 'No upcoming milestones in the loaded stories.' : 'No stories match in the loaded pages.'}</Text>
        <Control label="Browse all World stories" press={() =>
          change({ tab: 'Overview', country: undefined, region: undefined, topic: undefined, map: undefined, query: undefined })} />
      </>}
      {feed.page?.cursor && <Control label="More World stories" press={feed.more} />}
      {feed.page?.limited && <Text style={s.meta}>Source limit reached.</Text>}
      {(feed.stale || !visible.length) && <Control label="Refresh World" press={feed.refresh} />}
    </>}
  </View> });
  return <BrowseRows key={JSON.stringify([tab, sort, topic, region, country])} rows={rows} session={session}
    bottom={bottom} onRefresh={feed.refresh} refreshing={feed.loading && !!feed.page} />;
}
