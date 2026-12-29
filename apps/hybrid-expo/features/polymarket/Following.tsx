import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, findNodeHandle, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { ActionTray } from '@/components/ui/ActionTray';
import { tokens } from '@/theme';
import { Control, Rail, s } from './CivicFeed';
import { followKey, followTopics, leagueFollow, readFollows, readPage, setFollow, sourceTopic,
  weatherCities, type Follow, type FollowingPage } from './catalog/following';
import { readCompetitions, type Competition } from './catalog/sportsDirectory';
import type { useNavigationSession } from './navigationSession';

export type Navigation = ReturnType<typeof useNavigationSession>;
type Section = 'Following' | 'Leagues' | 'Topics' | 'Cities';
type Change = { item: Follow; on: boolean };

// Discovery is keyed by signer. These guards also suppress an earlier read
// after an account change or a request superseded by a new focus.
export function useFollowing(wallet: string | null, enabled: boolean) {
  const [snapshot, show] = useState<{ wallet: string | null; items: Follow[] }>();
  const [failure, fail] = useState<'load' | Change>();
  const [busy, loading] = useState(false);
  const [section, setSection] = useState<Section>();
  const trigger = useRef<View>(null);
  const returnTo = useRef<Navigation['destination'] | null>(null);
  const revision = useRef(0);
  const request = useCallback((change?: Change) => {
    const id = ++revision.current;
    loading(true);
    fail(undefined);
    const pending = change ? setFollow(AsyncStorage, wallet, change.item, change.on) : readFollows(AsyncStorage, wallet);
    void pending.then(items => {
      if (id === revision.current) show(previous =>
        previous?.wallet === wallet && JSON.stringify(previous.items) === JSON.stringify(items) ? previous : { wallet, items });
    }).catch(() => {
      if (id === revision.current) fail(change ?? 'load');
    }).finally(() => { if (id === revision.current) loading(false); });
  }, [wallet]);
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    request();
    return () => { revision.current++; };
  }, [enabled, request]));
  const items = snapshot?.wallet === wallet ? snapshot.items : undefined;
  return { wallet, items, busy, failure, request, section, setSection, trigger, returnTo };
}
export type Follows = ReturnType<typeof useFollowing>;

export function FollowStatus({ model }: { model: Follows }) {
  const { busy, failure, request } = model;
  if (busy) return <ActivityIndicator color={tokens.colors.accent} accessibilityLabel="Updating Following" />;
  return failure ? <Control label={failure === 'load' ? 'Couldn’t load Following. Retry'
    : 'Couldn’t save ' + failure.item.name + '. Retry'} press={() => request(failure === 'load' ? undefined : failure)} /> : null;
}

function Toggle({ item, model, compact }: { item: Follow; model: Follows; compact?: boolean }) {
  const on = model.items?.some(value => followKey(value) === followKey(item)) ?? false;
  const disabled = model.busy || !model.items || model.failure === 'load';
  const action = on ? 'Unfollow ' : 'Follow ';
  const section = item.type === 'topic' ? item.id.split(':')[0] : item.type === 'city' ? 'Weather' : 'League';
  return <Pressable accessibilityRole="button" accessibilityLabel={action + item.name + ', ' + section}
    disabled={disabled} accessibilityState={{ selected: on, disabled }} style={[s.control, s.row]}
    onPress={() => model.request({ item, on: !on })}>
    {!compact && <View style={s.flex}>
      <Text style={s.label}>{item.name}</Text><Text style={s.meta}>{section}</Text>
    </View>}
    <Text style={disabled ? s.meta : s.action}>{on ? 'Following' : 'Follow'}{compact && item.type !== 'league' && ' ' + item.name}</Text>
  </Pressable>;
}

export function FollowLeague({ model, competition }: { model: Follows; competition: Competition }) {
  return <View><Toggle compact item={leagueFollow(competition)} model={model} /><FollowStatus model={model} /></View>;
}

export function useLeagues(enabled: boolean) {
  const [data, set] = useState<Competition[]>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let ignore = false;
    fail(false);
    void readCompetitions().then(rows => { if (!ignore) set(rows); }, () => { if (!ignore) fail(true); });
    return () => { ignore = true; };
  }, [enabled, attempt]);
  return { data, failed, retry: () => retry(n => n + 1) };
}

function Preferences({ model }: { model: Follows }) {
  const [query, type] = useState('');
  const [page, setPage] = useState<FollowingPage>();
  const [failed, fail] = useState(false);
  const [busy, loading] = useState(false);
  const [attempt, retry] = useState(0);
  const section = model.section!;
  const leagues = useLeagues(section === 'Leagues');
  const cursor = useRef<FollowingPage['cursor']>(undefined);
  useEffect(() => {
    if (section !== 'Cities') return;
    const ctrl = new AbortController();
    loading(true);
    fail(false);
    void readPage({ tagSlug: 'daily-temperature' }, ctrl.signal, cursor.current).then(next => {
      if (ctrl.signal.aborted) return;
      setPage(last => ({ ...next, items: [...(cursor.current && last ? last.items : []), ...next.items] }));
    }).catch(() => { if (!ctrl.signal.aborted) fail(true); })
      .finally(() => { if (!ctrl.signal.aborted) loading(false); });
    return () => ctrl.abort();
  }, [attempt, section]);
  const items = section === 'Topics' ? followTopics : section === 'Cities' ? weatherCities(page?.items ?? [])
    : section === 'Leagues' ? leagues.data?.map(leagueFollow) ?? [] : model.items ?? [];
  const visible = items.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  const pending = section === 'Cities' ? busy : section === 'Leagues' && !leagues.data && !leagues.failed;
  const error = section === 'Cities' ? failed : section === 'Leagues' && leagues.failed;
  return <>
    <Rail items={['Following', 'Leagues', 'Topics', 'Cities']} selected={section} label="Discover preferences"
      choose={name => model.setSection(name as Section)} />
    <View style={s.block}>
      <FollowStatus model={model} />
      {section !== 'Following' && <TextInput placeholder={'Find ' + section.toLowerCase()}
        accessibilityLabel={'Find ' + section.toLowerCase()} placeholderTextColor={tokens.colors.accent}
        style={[s.control, s.label]} autoCorrect={false} value={query} onChangeText={type} />}
      {pending && <ActivityIndicator color={tokens.colors.accent} accessibilityLabel={'Loading ' + section} />}
      {error && <Control label={'Couldn’t load ' + section + '. Retry'}
        press={section === 'Cities' ? () => retry(n => n + 1) : leagues.retry} />}
      {!visible.length && !pending && !error && model.items && model.failure !== 'load' &&
        <Text style={s.meta}>{section === 'Following' ? 'Choose leagues, topics or cities to see their markets here.'
          : 'No matches in the loaded list.'}</Text>}
      {visible.map(item => <Toggle key={followKey(item)} {...{ item, model }} />)}
      {section === 'Cities' && page?.cursor && !error && !pending && <Control label="More cities"
        press={() => { cursor.current = page.cursor; retry(n => n + 1); }} />}
    </View>
  </>;
}

export function DiscoverPreferences({ model }: { model: Follows }) {
  return <ActionTray title="Discover preferences" backHandledByParent visible={!!model.section}
    restoreFocusRef={model.trigger} onDismiss={() => model.setSection(undefined)}>
    {!!model.section && <Preferences key={model.section} model={model} />}
  </ActionTray>;
}

export function ManageFollowing({ model, cities }: { model: Follows; cities?: boolean }) {
  return <Control trigger={model.trigger} label={cities ? 'Follow a city' : 'Discover preferences'}
    press={() => model.setSection(cities ? 'Cities' : 'Following')} />;
}

export const personalNames = { Discover: 'Following', More: 'Yours', Politics: 'My politics', World: 'My World' };

export function FollowingBar({ model, session }: { model: Follows; session: Navigation }) {
  const { state, destination, update } = session;
  const entry = useRef<View>(null);
  const { returnTo } = model;
  useEffect(() => {
    if (returnTo.current !== destination || state.personal) return;
    returnTo.current = null;
    requestAnimationFrame(() => {
      const tag = findNodeHandle(entry.current);
      if (tag != null) AccessibilityInfo.setAccessibilityFocus(tag);
    });
  }, [returnTo, destination, state.personal]);
  if (destination === 'Sports' || destination === 'Crypto') return null;
  const { anchorId, anchorOffset, anchorIndex, scrollY, category, segment, world } = state;
  const topic = destination === 'Politics' ? sourceTopic('Politics', segment) :
    destination === 'World' ? sourceTopic('World', world?.topic) : sourceTopic(category, segment);
  function open(only?: Follow) {
    returnTo.current = destination;
    update({ personal: { origin: { anchorId, anchorOffset, anchorIndex, scrollY }, only: only && followKey(only) },
      anchorId: null, anchorIndex: 0, anchorOffset: 0, scrollY: 0 });
  }
  const home = destination === 'Discover';
  return <View style={home ? s.block : s.row}>
    <View style={s.row}>
      <Control trigger={entry} label={personalNames[destination]} press={() => open()} />
      {home && <ManageFollowing model={model} />}
      {topic && <Toggle compact model={model} item={topic} />}
      {category === 'Weather' && <ManageFollowing model={model} cities />}
    </View>
    <FollowStatus model={model} />
    {home && !!model.items?.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="Followed sources">
      {model.items.map(item => <Control key={followKey(item)}
        label={item.type === 'topic' && followTopics.filter(topic => topic.name === item.name).length > 1
          ? item.name + ' in ' + item.id.split(':')[0] : item.name}
        press={() => item.type === 'league' ? session.enterLeague(item.id) : open(item)} />)}
    </ScrollView>}
  </View>;
}
