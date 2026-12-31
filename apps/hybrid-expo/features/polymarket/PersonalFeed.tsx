import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { tokens } from '@/theme';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { Control, Questions, s, type FeedProps } from './CivicFeed';
import { FollowStatus, ManageFollowing, personalNames, useLeagues, type Follows } from './Following';
import { PersonalActivity } from './PersonalActivity';
import { UpdatesButton, type UpdatesEntry } from './UpdatesInbox';
import { BrowseRows } from './PolymarketBrowseShell';
import { feedSources, followedEvents, followKey, inPersonalView, readPage,
  type FeedSource, type Follow, type PersonalScope, type SourceRead } from './catalog/following';

type Props = Pick<FeedProps, 'session' | 'bottom' | 'remember'> & { model: Follows; scope: PersonalScope; updates?: UpdatesEntry };

function Markets({ list, remember }: Pick<Props, 'remember'> & { list: Follow[] }) {
  const leagues = list.filter(item => item.type === 'league');
  const directory = useLeagues(!!leagues.length);
  const sources = useMemo(() => feedSources(list, directory.data ?? []), [list, directory.data]);
  const [pages, set] = useState(new Map<string, SourceRead>());
  const [now, tick] = useState(Date.now);
  useFocusedAppStateInterval(() => tick(Date.now()), 15_000, { runImmediately: true });
  const requests = useRef(new Map<string, AbortController>());
  const depths = useRef(new Map<string, number>());
  const load = useCallback(async ({ key, filters }: FeedSource, previous?: SourceRead) => {
    const controller = new AbortController();
    requests.current.get(key)?.abort();
    requests.current.set(key, controller);
    const cursor = previous?.page?.cursor;
    const pending = cursor ? 'more' : 'refresh';
    set(rows => new Map(rows).set(key, { ...rows.get(key), pending, failed: undefined }));
    try {
      let next = await readPage(filters, controller.signal, cursor);
      // Returning from inspection rechecks the same page depth. A fresh
      // first page cannot silently drop the event the user just opened.
      const depth = depths.current.get(key) ?? 1;
      let count = cursor ? depth + 1 : 1;
      while (!controller.signal.aborted && next.cursor && count < depth) {
        const more = await readPage(filters, controller.signal, next.cursor);
        next = { ...more, items: [...next.items, ...more.items] };
        count++;
      }
      if (controller.signal.aborted) return;
      depths.current.set(key, count);
      const page = { ...next, items: [...(previous?.page?.items ?? []), ...next.items] };
      set(rows => new Map(rows).set(key, { page, at: previous?.at ?? Date.now() }));
    } catch {
      if (!controller.signal.aborted) set(rows => new Map(rows).set(key, {
        ...rows.get(key), pending: undefined, failed: pending,
      }));
    }
  }, []);
  useFocusEffect(useCallback(() => {
    const active = requests.current;
    const queue = sources.slice();
    let ignore = false;
    async function read() {
      while (!ignore && queue.length) await load(queue.shift()!);
    }
    for (let i = 0; i < 3; i++) void read();
    return () => {
      ignore = true;
      active.forEach(request => request.abort());
      active.clear();
    };
  }, [sources, load]));

  const groups = useMemo(() => followedEvents(sources, pages, now), [sources, pages, now]);
  const loading = (!!leagues.length && !directory.data && !directory.failed) ||
    sources.some(source => !pages.has(source.key) || pages.get(source.key)?.pending);
  const failures = sources.some(source => pages.get(source.key)?.failed) || directory.failed;
  const missing = directory.data && leagues.filter(item => !directory.data!.some(c => c.key === item.id));
  return <>
    {(loading || failures || !!missing?.length || !groups.length || groups.some(row => row.stale)) && <View style={s.block}>
      {loading && <ActivityIndicator accessibilityLabel="Loading followed markets" color={tokens.colors.accent} />}
      {directory.failed && <Control label="Couldn’t load followed leagues. Retry" press={directory.retry} />}
      {!!missing?.length && <Control label={'Unavailable leagues   ' + missing.map(item => item.name).join(', ') + '. Retry'}
        press={directory.retry} />}
      {!groups.length && !loading && !failures && !missing?.length &&
        <Text style={s.meta}>No matches in the loaded events.</Text>}
      {groups.some(row => row.stale) && <Text style={s.meta} accessibilityLiveRegion="polite">
        Last available events. Refresh stale sources for current chances.
      </Text>}
      {sources.map(source => {
        const read = pages.get(source.key);
        if (!read || read.pending) return null;
        if (read.failed) return <Control key={source.key} label={'Couldn’t load ' + source.name + '. Retry'}
          press={() => void load(source, read.failed === 'more' ? read : undefined)} />;
        if (now - (read.at ?? 0) >= 90_000) return <Control key={source.key} label={'Refresh ' + source.name}
          press={() => void load(source)} />;
        return null;
      })}
    </View>}
    {groups.map(({ group, stale }) => <Questions key={group.id} item={{ group }} remember={remember} stale={stale} />)}
    {sources.map(source => {
      const read = pages.get(source.key);
      return read?.page?.cursor && !read.pending && !read.failed && <Control key={source.key}
        label={'More from ' + source.name} press={() => void load(source, read)} />;
    })}
  </>;
}

export function PersonalFeed({ session, model, remember, bottom, scope, updates }: Props) {
  const { items, wallet } = model;
  const only = session.state.personal?.only;
  const list = useMemo(() => (items ?? []).filter(item => inPersonalView(item, scope) &&
    (!only || followKey(item) === only)), [items, only, scope]);
  const title = personalNames[scope];
  const rows = [
    { id: 'manage', content: <View style={s.block}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={[s.title, s.flex]}>{title}</Text>
        <ManageFollowing model={model} />
      </View>
      <FollowStatus model={model} />
      {!!only && <View style={s.row}>
        <Text style={s.label}>{list[0]?.name}</Text>
        <Control label="All followed markets" press={() => session.update({
          personal: { origin: session.state.personal!.origin }, anchorId: null, anchorIndex: 0, anchorOffset: 0, scrollY: 0,
        })} />
      </View>}
      {items && !list.length && <Text style={s.meta}>Follow a league, topic or city to see its markets here.</Text>}
      <View style={s.row}>
        {scope === 'Discover' ? <>
          <Control label="Browse leagues" press={() => { session.back(); session.select('Sports'); }} />
          <Control label="Explore categories" press={() => { session.back(); session.openCategory(); }} />
        </> : <Control label={'Back to ' + scope} press={session.back} />}
      </View>
    </View> },
    { id: 'updates', content: updates && <UpdatesButton {...updates} /> },
    { id: 'activity', content: wallet && <PersonalActivity key={wallet} {...{ wallet, scope, remember }} /> },
    { id: 'markets', content: !!list.length && <Markets key={JSON.stringify(list.map(followKey))}
      list={list} remember={remember} /> },
  ];
  return <BrowseRows key={scope} rows={rows} session={session} bottom={bottom} refreshing={false} />;
}
