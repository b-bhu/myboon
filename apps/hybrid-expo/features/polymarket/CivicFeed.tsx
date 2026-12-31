import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { useOddsFormat } from '@/hooks/useOddsFormat';
import { formatPreviewOdds } from './previewOdds';
import { semantic, tokens } from '@/theme';
import { civicEvents, civicPage, type CivicEvent } from './catalog/civic';
import type { Match } from './catalog/model';
import type { SearchLine } from './catalog/universalSearch';
import type { useNavigationSession } from './navigationSession';
import { getPolymarketInspectionHref } from './polymarket.navigation';

export type FeedProps = {
  following?: React.ReactNode;
  session: ReturnType<typeof useNavigationSession>;
  bottom: number;
  remember: (trigger: RefObject<View | null>) => void;
  calendarRef: RefObject<View | null>;
  calendar: () => void;
};
type Page = Awaited<ReturnType<typeof civicPage>>;
export function useCivicFeed(tag: string) {
  const [page, setPage] = useState<Page>();
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<'refresh' | 'more'>();
  const [now, setNow] = useState(Date.now);
  const [observed, setObserved] = useState(0);
  const request = useRef<AbortController | null>(null);
  const cursors = useRef(new Set<Page['cursor']>());
  const load = useCallback(async (cursor?: Page['cursor']) => {
    request.current?.abort();
    const ctrl = new AbortController();
    request.current = ctrl;
    setLoading(true);
    try {
      const next = await civicPage(tag, cursor, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!cursor) {
        cursors.current.clear();
        setObserved(Date.now());
      } else cursors.current.add(cursor);
      if (next.cursor && cursors.current.has(next.cursor)) throw Error('Repeated page');
      setFailure(undefined);
      setPage(prev => {
        const byId = new Map<string, Match>();
        for (const event of [...(cursor && prev ? prev.items : []), ...next.items]) byId.set(event.id, event);
        return { ...next, items: [...byId.values()] };
      });
      setNow(Date.now());
    } catch {
      if (!ctrl.signal.aborted) setFailure(cursor ? 'more' : 'refresh');
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }, [tag]);
  useEffect(() => {
    setPage(undefined);
    void load();
    return () => request.current?.abort();
  }, [load]);
  useFocusedAppStateInterval(() => setNow(Date.now()), 15_000, { runImmediately: true });
  const events = useMemo(() => page ? civicEvents(page.items, now) : [], [page, now]);
  return {
    events, page, now, loading, failure, observed, stale: !!failure || now - observed > 90_000,
    refresh: () => void load(), more: () => void load(page?.cursor),
    retry: () => void load(failure === 'more' ? page?.cursor : undefined),
  };
}

export function Control({ label, active, press, trigger }: {
  label: string; active?: boolean; press: () => void; trigger?: RefObject<View | null>;
}) {
  return <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={active === undefined ? undefined : { selected: active }}
    style={[s.control, active && s.active]} onPress={press}>
    <Text style={active === false ? s.meta : s.action}>{label}</Text>
  </Pressable>;
}
export function Rail({ items, selected, choose, label }: {
  items: readonly string[]; selected: string; choose: (name: string) => void; label: string;
}) {
  return <ScrollView horizontal accessibilityLabel={label} contentContainerStyle={s.rail} showsHorizontalScrollIndicator={false}>
    {items.map(item => <Control key={item} label={item} active={item === selected} press={() => choose(item)} />)}
  </ScrollView>;
}

export function Choice({ choice, remember, line, stale }: {
  choice: SearchLine['choices'][number]; remember: FeedProps['remember']; line: SearchLine; stale: boolean;
}) {
  const router = useRouter();
  const ref = useRef<View>(null);
  const { target, label, probability } = choice;
  const { format } = useOddsFormat();
  const price = formatPreviewOdds(stale ? null : probability, format, 2);
  return <Pressable ref={ref} style={s.option} disabled={!target} accessibilityRole="button"
    accessibilityLabel={'Inspect ' + line.label + ', ' + label + ', ' + price}
    accessibilityState={{ disabled: !target }} onPress={() => {
      if (!target) return;
      remember(ref);
      router.push(getPolymarketInspectionHref(target));
    }}>
    <Text style={[s.label, s.flex]}>{label}</Text><Text style={target ? s.action : s.meta}>{price}</Text>
  </Pressable>;
}

export function Questions({ item, remember, stale, story }: {
  item: Pick<CivicEvent, 'group'>; remember: FeedProps['remember']; stale: boolean;
  story?: { open: () => void; context: string };
}) {
  const [count, setCount] = useState(3);
  const [broken, setBroken] = useState<string>();
  const { group } = item;
  const header = <View style={s.row}>
    {!!group.image && broken !== group.image && <Image source={group.image} style={s.image} onError={() => setBroken(group.image ?? '')} />}
    <Text style={[s.title, s.flex]} accessibilityRole="header">{group.title}</Text>
  </View>;
  return <View style={s.block}>
    {story ? <Pressable accessibilityRole="button" accessibilityLabel={'Open story ' + group.title}
      accessibilityHint={story.context || undefined} style={s.gap} onPress={story.open}>
      {header}
      <View style={s.row}>
        <Text style={[s.meta, s.flex]}>{story.context}</Text>
        <Text style={s.action}>View story</Text>
      </View>
    </Pressable> : header}
    {group.lines.slice(0, count).map(line => <View key={line.id} style={s.gap}>
      {line.label !== group.title && <Text style={s.label}>{line.label}</Text>}
      <Text style={s.meta}>{stale ? 'Last available details' : line.status}
        {Number.isFinite(line.closeTime) ? '   ' + new Date(line.closeTime).toUTCString() : '   Deadline unavailable'}</Text>
      <View style={s.row}>{line.choices.map((choice, index) => <Choice key={choice.target?.assetId ?? index}
        {...{ choice, remember, line, stale }} />)}</View>
    </View>)}
    {group.lines.length > 3 && <Control label={count < group.lines.length
      ? 'More outcomes (' + (group.lines.length - count) + ')' : 'Show fewer outcomes'}
      press={() => setCount(count < group.lines.length ? count + 6 : 3)} />}
  </View>;
}

export const s = StyleSheet.create({
  block: { paddingVertical: tokens.spacing.md, paddingHorizontal: tokens.spacing.lg, gap: tokens.spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
  rail: { paddingHorizontal: tokens.spacing.sm, gap: tokens.spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: tokens.spacing.sm },
  flex: { flex: 1 },
  gap: { gap: tokens.spacing.xs },
  image: { height: 40, width: 40, borderRadius: tokens.radius.md },
  title: { color: semantic.text.primary, fontSize: tokens.fontSize.lg, fontWeight: '700' },
  label: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '600' },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
  action: { color: semantic.text.accentDim, fontSize: tokens.fontSize.md, fontWeight: '700' },
  control: { minHeight: 44, justifyContent: 'center', paddingHorizontal: tokens.spacing.sm },
  active: { backgroundColor: semantic.background.lift, borderRadius: tokens.radius.md },
  option: { minHeight: 48, minWidth: 122, flex: 1, flexDirection: 'row', alignItems: 'center', gap: tokens.spacing.xs,
    backgroundColor: semantic.background.surface, paddingHorizontal: tokens.spacing.sm, borderRadius: tokens.radius.md },
});
