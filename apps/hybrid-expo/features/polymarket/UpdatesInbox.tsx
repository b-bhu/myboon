import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionTray } from '@/components/ui/ActionTray';
import { semantic, tokens } from '@/theme';
import { WatchSignIn } from './WatchSave';
import type { Filter, Kind, Model, Row } from './updatesDigest';

export type UpdatesEntry = { model: Model; show: (ref: RefObject<View | null>) => void };
export function UpdatesButton({ model, show, compact = false }: UpdatesEntry & { compact?: boolean }) {
  const trigger = useRef<View>(null);
  const label = model.phase === 'signedOut' ? 'Updates, sign in' : `Updates, ${model.unread} unread`;
  return <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={label}
    accessibilityHint="Review activity and saved market updates" style={compact ? s.icon : s.summary}
    onPress={() => show(trigger)}>
    <MaterialIcons name="notifications-none" size={23} color={semantic.text.primary} />
    {!compact && <View style={s.flex}>
      <Text style={s.title}>Updates</Text>
      <Text style={s.meta}>{model.phase === 'signedOut' ? 'Sign in to see your updates' :
        `${model.sinceVisit} since your last visit`}</Text>
    </View>}
    {model.unread > 0 && <Text style={compact ? s.badge : s.count}>{model.unread}</Text>}
  </Pressable>;
}

const labels: Record<Kind, string> = { order: 'Order update', fill: 'Fill confirmed', settlement: 'Settlement', claim: 'Claim',
  move: 'Significant move', result: 'Saved result', closing: 'Closing soon', alert: 'Market alert' };
const filters: Filter[] = ['All', 'Activity', 'Watching'];
const switches = [['results', 'Saved results'], ['closing', 'Closing reminders'], ['moves', 'Significant moves']] as const;
const percent = (value: number) => `${Number((value * 100).toFixed(2))}%`;
type Props = { model: Model; close: () => void; remember: (ref: RefObject<View | null>) => void;
  nodes: Map<string, View>; preferences: boolean; setPreferences: (value: boolean) => void };

function Item({ row, model, remember, nodes }: Pick<Props, 'model' | 'remember' | 'nodes'> & { row: Row }) {
  const trigger = useRef<View>(null);
  const refs = useRef(new Map<string, RefObject<View | null>>());
  const label = [row.unread ? 'Unread' : 'Read', labels[row.kind], row.title, row.target.side,
    row.target.roundSlug, row.orderId, row.orderStatus, row.claimId && 'Claimed',
    !!row.disputedCollections?.length && 'Payment pending verification'].filter(Boolean).join(', ');
  return <View style={s.row}>
    <Pressable ref={node => { trigger.current = node; if (node) nodes.set(row.key, node); else nodes.delete(row.key); }}
      accessibilityRole="button" accessibilityLabel={label} style={s.button}
      onPress={() => { remember(trigger); model.open(row.key); }}>
      <Text style={row.unread ? s.count : s.meta}>{row.unread ? 'Unread · ' : ''}{labels[row.kind]}</Text>
      <Text style={s.title}>{row.title} · {row.target.side}</Text>
      <Text style={s.meta}>{row.at > 0 ? new Date(row.at).toLocaleString() : 'Settlement date unavailable'}</Text>
      {!!row.target.roundSlug && <Text style={s.meta}>{row.target.roundSlug}</Text>}
      {!!row.orderId && <Text style={s.meta}>Order {row.orderId} · {row.fillIds.length} fills</Text>}
      {!!row.orderStatus && <Text style={s.text}>{row.orderStatus}</Text>}
      {!!row.disputedCollections?.length && <Text style={s.text}>Payment pending verification</Text>}
      {row.pnl != null && <Text style={s.text}>Realized P&L {row.pnl}</Text>}
      {!!row.claimId && <Text style={s.text}>Claimed · {row.claimId}</Text>}
      {row.price != null && row.baseline != null && <Text style={s.text}>{percent(row.baseline)} → {percent(row.price)}</Text>}
      {row.savePrice != null && <Text style={s.meta}>Saved at {percent(row.savePrice)}</Text>}
    </Pressable>
    {row.receiptIds.map(id => {
      let ref = refs.current.get(id);
      if (!ref) { ref = { current: null }; refs.current.set(id, ref); }
      const receipt = ref;
      const nodeKey = JSON.stringify([row.key, id]);
      const fills = row.receiptIds.filter(value => !value.startsWith('order:') && !value.startsWith('attempt:'));
      const name = id.startsWith('order:') ? 'Order receipt' : row.orderId && id.startsWith('attempt:') ? 'Cancellation receipt'
        : row.kind === 'fill' ? 'Fill receipt ' + (fills.indexOf(id) + 1)
        : id.startsWith('settlement:') ? 'Settlement receipt' : id.startsWith('attempt:') ? 'Claim receipt'
        : id.startsWith('activity:') ? 'Venue payment receipt' : 'Receipt ' + (row.receiptIds.indexOf(id) + 1);
      return <Pressable key={id} ref={node => {
        receipt.current = node;
        if (node) nodes.set(nodeKey, node); else nodes.delete(nodeKey);
      }} accessibilityRole="button" accessibilityLabel={'Open ' + name + ' for ' + row.title}
        accessibilityHint={[row.target.side, row.target.roundSlug, row.orderId].filter(Boolean).join(', ')}
        style={s.button} onPress={() => { remember(receipt); model.open(row.key, id); }}>
        <Text style={s.count}>{name}</Text>
      </Pressable>;
    })}
  </View>;
}

export function UpdatesInbox({ model, close, remember, nodes, preferences, setPreferences }: Props) {
  const insets = useSafeAreaInsets();
  const settings = useRef<View>(null);
  const [summary, setSummary] = useState<number | null>(null);
  const signedIn = model.phase !== 'signedOut';
  useEffect(() => {
    if (summary !== null || (model.phase !== 'ready' && model.phase !== 'empty' && model.phase !== 'stale')) return;
    setSummary(model.sinceVisit);
    model.visit();
  }, [summary, model.phase, model.sinceVisit, model.visit]);
  return <View accessibilityViewIsModal style={[s.screen, { paddingTop: insets.top }]}>
    <View style={s.rail}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back from Updates" style={s.icon}
        onPress={() => { if (!model.back()) close(); }}>
        <MaterialIcons name="arrow-back" size={24} color={semantic.text.primary} />
      </Pressable>
      <Text accessibilityRole="header" style={[s.title, s.flex]}>Updates · {model.unread} unread</Text>
      {signedIn && <Pressable ref={settings} accessibilityRole="button" accessibilityLabel="Update preferences"
        onPress={() => setPreferences(true)} style={s.icon}>
        <MaterialIcons name="tune" size={24} color={tokens.colors.accent} />
      </Pressable>}
    </View>
    {!signedIn ? <View style={s.body}><WatchSignIn /></View> : <>
      <View accessibilityRole="tablist" style={s.rail}>
        {filters.map(name => <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name}
          accessibilityState={{ selected: model.filter === name }} onPress={() => model.select(name)}
          style={[s.tab, model.filter === name && s.selected]}><Text style={s.title}>{name}</Text></Pressable>)}
      </View>
      <ScrollView contentContainerStyle={[s.body, { paddingBottom: insets.bottom + 20 }]}>
        {summary !== null && <Text style={s.meta}>{summary} since your last visit</Text>}
        <Pressable accessibilityRole="button" accessibilityLabel={'Mark ' + model.filter + ' read'} style={s.button}
          onPress={model.markRead}><Text style={s.count}>Mark {model.filter} read</Text></Pressable>
        {model.phase === 'loading' && <ActivityIndicator accessibilityLabel="Loading updates" color={tokens.colors.accent} />}
        {(model.phase === 'failed' || model.phase === 'stale') && <View style={s.row}>
          <Text accessibilityLiveRegion="polite" style={s.text}>{model.phase === 'stale' ? 'Showing earlier updates. Some information may be stale.' : 'Couldn’t load updates.'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Retry updates" style={s.button} onPress={() => model.retry('sources')}><Text style={s.count}>Retry</Text></Pressable>
        </View>}
        {model.missing && <View style={s.row} accessibilityLiveRegion="polite">
          <Text accessibilityRole="header" style={s.title}>Destination unavailable</Text>
          <Text style={s.text}>{model.missing.title} · {model.missing.target.side}</Text>
          <Text style={s.meta}>{model.missing.target.roundSlug ?? model.missing.target.marketId}</Text>
          {!!model.missing.receiptId && <Text style={s.meta}>Receipt {model.missing.receiptId}</Text>}
          <Pressable accessibilityRole="button" accessibilityLabel="Retry destination" onPress={() => model.retry('destination')} style={s.button}><Text style={s.count}>Retry destination</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to update" onPress={model.back} style={s.button}><Text style={s.count}>Back to update</Text></Pressable>
        </View>}
        {!model.rows.length && (model.phase === 'ready' || model.phase === 'empty') && <Text style={s.meta}>No updates here yet.</Text>}
        {[false, true].map(earlier => {
          const rows = model.rows.filter(row => row.earlier === earlier);
          return rows.length ? <View key={String(earlier)}>
            <Text accessibilityRole="header" style={s.title}>{earlier ? 'Earlier' : 'Recent'}</Text>
            {rows.map(row => <Item key={row.key} {...{ row, model, nodes, remember }} />)}
          </View> : null;
        })}
      </ScrollView>
    </>}
    <ActionTray title="Update preferences" visible={preferences} restoreFocusRef={settings}
      onDismiss={() => setPreferences(false)} backHandledByParent>
      <ScrollView contentContainerStyle={s.body}>
        {switches.map(([key, label]) => <View key={key} style={s.rail}>
          <Text style={[s.text, s.flex]}>{label}</Text>
          <Switch accessibilityLabel={label} value={model.prefs[key]} onValueChange={value => model.configure({ [key]: value })} />
        </View>)}
        <Text style={s.title}>Move threshold in percentage points</Text>
        <View style={s.rail}>{([3, 5, 10, 20] as const).map(threshold => <Pressable key={threshold}
          accessibilityRole="radio" accessibilityLabel={threshold + ' percentage points'}
          accessibilityState={{ checked: threshold === model.prefs.threshold }}
          style={[s.tab, threshold === model.prefs.threshold && s.selected]} onPress={() => model.configure({ threshold })}>
          <Text style={s.title}>{threshold}</Text></Pressable>)}</View>
        <Pressable accessibilityRole="button" accessibilityLabel="Manage alerts" style={s.button}
          onPress={() => { setPreferences(false); model.manageAlerts(); }}><Text style={s.count}>Manage alerts</Text></Pressable>
      </ScrollView>
    </ActionTray>
  </View>;
}

const s = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, backgroundColor: semantic.background.screen },
  flex: { flex: 1 },
  rail: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingHorizontal: 12, gap: 6 },
  body: { padding: 16, gap: 12 },
  icon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  summary: { marginHorizontal: 16, padding: 12, borderRadius: 16, backgroundColor: tokens.colors.ground, flexDirection: 'row', gap: 10, alignItems: 'center' },
  badge: { position: 'absolute', top: 0, right: 0, backgroundColor: tokens.colors.accent, color: tokens.colors.backgroundDark, borderRadius: 10, paddingHorizontal: 5, fontWeight: '700' },
  title: { color: semantic.text.primary, fontSize: 16, fontWeight: '700' },
  text: { color: semantic.text.primary, fontSize: 15 },
  meta: { color: semantic.text.dim, fontSize: 14 },
  count: { color: tokens.colors.accent, fontSize: 15, fontWeight: '700' },
  row: { paddingVertical: 12, borderBottomWidth: 1, borderColor: tokens.colors.borderMuted, gap: 6 },
  button: { minHeight: 44, justifyContent: 'center', gap: 5 },
  tab: { minHeight: 44, flexGrow: 1, paddingHorizontal: 10, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: semantic.background.lift },
});
