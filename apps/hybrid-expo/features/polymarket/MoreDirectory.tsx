import AsyncStorage from '@react-native-async-storage/async-storage';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActionTray } from '@/components/ui/ActionTray';
import { semantic, tokens } from '@/theme';
import { categories, changePins, directory, readPins, savePins, topicTags, type Category, type PinAction } from './catalog/moreDirectory';
import { defaults } from './catalog/marketFinder';
import { BrowseRows } from './PolymarketBrowseShell';
import { SearchResults } from './UniversalSearch';
import { getPolymarketInspectionHref } from './polymarket.navigation';
import type { useNavigationSession } from './navigationSession';

type Navigation = ReturnType<typeof useNavigationSession>;
export type Shortcut = 'Search' | 'All markets' | 'Calendar' | 'Today' | 'This weekend' | 'Upcoming releases';
export const windows = { Today: 'today', 'This weekend': 'weekend', 'Upcoming releases': 'releases' } as const;

// Discovery is keyed by wallet. An in-flight write stays with the storage key
// captured when it began, even if another wallet opens the directory.
export function usePins(wallet: string | null, enabled: boolean) {
  const [pins, setPins] = useState<Category[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'readError' | 'writeError'>('loading');
  const [attempt, retry] = useState(0);
  const [manage, setManage] = useState(false);
  const manageRef = useRef<View>(null);
  const busy = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    let ignore = false;
    setStatus('loading');
    void readPins(AsyncStorage, wallet).then(list => {
      if (!ignore) { setPins(list); setStatus('ready'); }
    }, () => { if (!ignore) setStatus('readError'); });
    return () => { ignore = true; };
  }, [attempt, enabled, wallet]);
  const locked = status === 'loading' || status === 'saving' || status === 'readError';
  async function write(next: Category[]) {
    if (busy.current) return;
    busy.current = true;
    setStatus('saving');
    try {
      await savePins(AsyncStorage, wallet, next);
      setStatus('ready');
    } catch { setStatus('writeError'); }
    finally { busy.current = false; }
  }
  function change(id: Category, action: PinAction = 'toggle') {
    if (locked || busy.current) return;
    const next = changePins(pins, id, action);
    setPins(next);
    void write(next);
  }
  const error = status === 'readError' || status === 'writeError' ?
    <Pressable accessibilityRole="button" onPress={() => status === 'readError' ? retry(n => n + 1) : void write(pins)}
      style={s.action}>
      <Text accessibilityLiveRegion="polite" style={s.link}>{status === 'readError' ?
        'Couldn’t load pins. Retry' : 'Pins not saved. Retry'}</Text>
    </Pressable> : null;
  return { pins, locked, error, change, manage, setManage, manageRef,
    tabs: pins.map(id => ({ id, label: directory[id].name })) };
}
type Model = ReturnType<typeof usePins>;

function Pin({ id, model }: { id: Category; model: Model }) {
  const on = model.pins.includes(id);
  return <Pressable disabled={model.locked} accessibilityRole="button" style={s.icon}
    accessibilityState={{ selected: on, disabled: model.locked }}
    accessibilityLabel={(on ? 'Unpin ' : 'Pin ') + directory[id].name} onPress={() => model.change(id)}>
    <MaterialIcons name="push-pin" size={21} color={on ? tokens.colors.accent : semantic.text.dim} />
  </Pressable>;
}

export function ManagePins({ model }: { model: Model }) {
  return <ActionTray visible={model.manage} title="Main navigation" backHandledByParent
    restoreFocusRef={model.manageRef} onDismiss={() => model.setManage(false)}>
    {model.error}
    {!model.pins.length && <Text style={s.detail}>Pin a category to put it after Discover.</Text>}
    {model.pins.map((id, i) => {
      const title = directory[id].name;
      return <View key={id} style={s.group}>
        <View style={s.row}><Text style={s.title}>{title}</Text><Pin id={id} model={model} /></View>
        <View style={s.row}>
          {(['first', 'up', 'down'] as const).map(action => {
            const label = action === 'first' ? 'Move first' : action === 'up' ? 'Move up' : 'Move down';
            const disabled = model.locked || (action === 'down' ? i === model.pins.length - 1 : !i);
            return <Pressable key={action} accessibilityRole="button" accessibilityLabel={label + ' ' + title}
              style={s.action} disabled={disabled} accessibilityState={{ disabled }}
              onPress={() => model.change(id, action)}>
              <Text style={disabled ? s.detail : s.link}>{label}</Text>
            </Pressable>;
          })}
        </View>
      </View>;
    })}
  </ActionTray>;
}

type Props = { model: Model; session: Navigation; bottom: number;
  following?: React.ReactNode;
  open: (which: Shortcut, trigger: RefObject<View | null>) => void };
function Link({ name, open }: { name: Shortcut; open: Props['open'] }) {
  const trigger = useRef<View>(null);
  return <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={name in windows ? 'Open ' + name : name} style={s.action}
    onPress={() => open(name, trigger)}><Text style={s.link}>{name}</Text></Pressable>;
}
export function MoreDirectory({ session, model, bottom, open, following }: Props) {
  const router = useRouter();
  const { category, segment } = session.state;
  const finder = useMemo(() => defaults(true), []);
  const controls = <View style={s.group}>
    <View style={s.row}>
      <Text accessibilityRole="header" style={s.title}>{category ? directory[category].name : 'Categories'}</Text>
      {!!category && <Pin id={category} model={model} />}
      <Pressable ref={model.manageRef} accessibilityRole="button" accessibilityLabel="Manage pins"
        style={s.action} onPress={() => model.setManage(true)}><Text style={s.link}>Manage pins</Text></Pressable>
    </View>
    {model.error}
    {following}
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {(['All markets', 'Calendar', 'Today', 'This weekend', 'Upcoming releases', 'Search'] as const)
        .map(name => <Link key={name} name={name} open={open} />)}
    </ScrollView>
  </View>;
  if (!category) return <BrowseRows session={session} bottom={bottom} refreshing={false}
    rows={[{ id: 'directory', content: controls }, ...categories.map(id => ({
      id, content: <View style={[s.row, s.group]}>
        <Pressable accessibilityRole="button" accessibilityLabel={'Browse ' + directory[id].name}
          style={s.entry} onPress={() => session.openCategory(id)}>
          <Text style={s.label}>{directory[id].name}</Text>
          <Text style={s.detail}>{Object.keys(topicTags(id)).slice(0, 3).join(', ')}</Text>
        </Pressable>
        <Pin id={id} model={model} />
      </View>,
    }))]} />;
  return <View style={[s.feed, { paddingBottom: bottom }]}>
    <SearchResults key={category + ':' + segment} broad={false}
      position={{ scrollY: session.state.scrollY, pages: session.state.categoryPages ?? 1,
        remember: (scrollY, categoryPages) => session.update({ scrollY, categoryPages }) }}
      criteria={{ scope: category, text: '', shortcut: null, topic: segment ?? undefined, finder }}
      onInspect={target => router.push(getPolymarketInspectionHref(target))}
      broaden={() => open('All markets', model.manageRef)}
      landing={<>{controls}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="Category topics">
          {['All', ...Object.keys(topicTags(category))].map(topic => {
            const active = topic === (segment ?? 'All');
            return <Pressable key={topic} accessibilityLabel={'Show ' + topic} accessibilityRole="button"
              accessibilityState={{ selected: active }} style={s.action}
              onPress={() => session.update({ segment: topic === 'All' ? null : topic, scrollY: 0, categoryPages: 1 })}>
              <Text style={active ? s.link : s.detail}>{topic}</Text>
            </Pressable>;
          })}
        </ScrollView>
      </>}
    />
  </View>;
}

const s = StyleSheet.create({
  feed: { flex: 1, paddingHorizontal: tokens.spacing.lg },
  group: { paddingHorizontal: tokens.spacing.md, paddingVertical: tokens.spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
  title: { color: semantic.text.primary, fontSize: tokens.fontSize.lg, fontWeight: '700', flex: 1 },
  entry: { flex: 1, gap: tokens.spacing.xs, justifyContent: 'center', minHeight: 52 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  icon: { minWidth: 46, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  label: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '600' },
  detail: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
  link: { color: semantic.text.accentDim, fontSize: tokens.fontSize.md, fontWeight: '700' },
  action: { minHeight: 46, minWidth: 44, paddingHorizontal: tokens.spacing.sm, justifyContent: 'center' },
});
