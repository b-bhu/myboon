import { rememberCatalog } from '../detail';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useProfileLauncher } from '../profile/launcher';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppProfileButton } from '@/components/AppProfileButton';
import { DiscoverySearchField } from '@/features/discovery/DiscoverySearchField';
import { DiscoveryBottomSheet } from '@/features/discovery/DiscoveryBottomSheet';
import { DiscoveryStateCard } from '@/features/discovery/DiscoveryStateCard';
import { MeteoraBack } from '@/features/meteora/components/MeteoraBack';
import { METEORA_COLORS as c, METEORA_TINTS as tint } from '@/features/meteora/meteora.theme';
import { useWallet } from '@/hooks/useWallet';
import {
  classes,
  defaults,
  freshness,
  initial,
  nextSort,
  select,
  summary,
  tabs,
  windows,
  type Filters,
} from './model';
import { Table } from './Table';
import { useDiscovery } from './useDiscovery';

function Choice({ label, on, press }: { label: string; on: boolean; press: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={press}
      style={[s.choice, on && s.on]}
    >
      <Text style={[s.caption, on && s.selected]}>{label}</Text>
    </Pressable>
  );
}

export default function DiscoveryScreen() {
  const launcher = useProfileLauncher();
  const router = useRouter(),
    insets = useSafeAreaInsets(),
    wallet = useWallet();
  const { data, failed, pulling, now, saved, toggle, refresh } = useDiscovery();
  const [o, set] = useState(initial);
  const [draft, edit] = useState<Filters | null>(null);
  const [picker, pick] = useState(false);
  const rows = useMemo(() => select(data, o, saved ?? new Set(), now), [data, o, saved, now]);
  const { available, comparison, stale } = freshness(data, now);
  const filters = summary(o.filters);
  const movers = o.tab === 'Movers';
  const searching = !!o.search.trim() || filters.length > 0;
  const clear = () => set({ ...o, filters: defaults, search: '' });
  const status = failed
    ? stale
      ? 'Refresh failed · Stale catalog'
      : 'Refresh failed · Cached markets'
    : stale
      ? 'Market catalog is stale'
      : !comparison
        ? 'Updating market history…'
        : rows.some((r) => r.stale)
          ? '◷ Stale quotes'
          : rows.some((r) => r.partial || r.price === null || r.oi === null)
            ? 'Some market data is unavailable'
            : null;
  const error = !available && (failed || !!data);
  const needsHistory = movers || o.filters.minimum > 0 || o.filters.direction !== 'Both';
  const empty =
    !comparison && needsHistory
      ? 'Updating market history…'
      : searching
        ? 'No matching markets'
        : movers
          ? 'No movers yet'
          : 'No saved markets yet';
  const retry = { label: 'Retry', onPress: () => void refresh(true) };
  return (
    <View style={[s.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={[s.row, s.header]}>
        <MeteoraBack onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        <Text style={s.title}>Phoenix</Text>
        <AppProfileButton
          label="Open Phoenix profile"
          connected={wallet.connected}
          triggerRef={launcher.ref}
          onPress={() => launcher.open()}
        />
      </View>
      <View style={[s.row, s.tools]}>
        <View style={[s.row, s.tabs]}>
          {tabs.map((tab) => (
            <Choice key={tab} label={tab} on={tab === o.tab} press={() => set({ ...o, tab, sort: undefined })} />
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Time window ' + o.window}
          accessibilityState={{ expanded: picker }}
          style={[s.row, s.control]}
          onPress={() => pick(!picker)}
        >
          <Text style={s.selected}>{o.window}</Text>
          <MaterialIcons name="expand-more" size={15} color={c.textDim} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Filters, ' + filters.length + ' active'}
          style={s.control}
          onPress={() => edit(o.filters)}
        >
          <MaterialIcons name="tune" size={19} color={c.text} />
          {filters.length > 0 && <Text style={s.count}>{filters.length}</Text>}
        </Pressable>
      </View>
      <View style={[s.row, s.search]}>
        <DiscoverySearchField
          value={o.search}
          onChangeText={(search) => set({ ...o, search })}
          placeholder="Search markets or names"
          accessibilityLabel="Search markets or names"
          placeholderTextColor={c.textDim}
          autoCorrect={false}
          autoCapitalize="none"
          icon={{ size: 17, color: c.textDim }}
          clear={{ icon: { name: 'cancel', size: 16, color: c.textDim } }}
          style={s.field}
        />
        <Text style={s.caption}>{rows.length}</Text>
      </View>
      {!!filters.length ? (
        <View style={[s.row, s.summary]}>
          <Text style={[s.caption, { flexShrink: 1 }]}>{filters.join(' · ')}</Text>
          <Pressable accessibilityRole="button" onPress={clear}>
            <Text style={s.link}>Clear</Text>
          </Pressable>
        </View>
      ) : (
        movers &&
        !o.search && (
          <Pressable
            accessibilityRole="button"
            style={s.summary}
            onPress={() => set({ ...o, filters: { ...o.filters, minimum: 100000 } })}
          >
            <Text style={s.link}>Show $100K+ volume</Text>
          </Pressable>
        )
      )}
      {available && status && (rows.length > 0 || failed || stale) ? (
        <View style={[s.row, s.summary]}>
          <Text style={[s.caption, { flexShrink: 1 }]}>{status}</Text>
          {failed && (
            <Pressable accessibilityRole="button" onPress={retry.onPress}>
              <Text style={s.link}>Retry</Text>
            </Pressable>
          )}
        </View>
      ) : null}
      {(!available && !error) || (o.tab === 'Saved' && !saved) ? (
        <ActivityIndicator style={s.center} accessibilityLabel="Loading Phoenix markets" color={c.primary} />
      ) : !rows.length ? (
        <DiscoveryStateCard
          title={error ? 'Phoenix unavailable' : empty}
          message={
            error
              ? 'Check your connection and try again.'
              : !searching && !movers
                ? 'Tap a star to save a market on this device.'
                : undefined
          }
          retry={error ? retry : searching ? { label: 'Clear', onPress: clear } : undefined}
          containerStyle={s.center}
          titleStyle={s.title}
          messageStyle={s.caption}
          retryTextStyle={s.link}
        />
      ) : (
        <Table
          rows={rows}
          saved={saved}
          options={o}
          toggle={toggle}
          pull={() => void refresh(true)}
          pulling={pulling}
          sort={(key) => set({ ...o, sort: nextSort(o, key) })}
          open={(symbol, marketId) => {
            rememberCatalog(data);
            router.push({ pathname: '/markets/phoenix/[symbol]', params: { symbol, marketId } });
          }}
        />
      )}
      {picker && (
        <Modal transparent visible onRequestClose={() => pick(false)} statusBarTranslucent>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityLabel="Dismiss window menu"
            onPress={() => pick(false)}
          />
          <View style={[s.menu, { top: insets.top + 104 }]}>
            {windows.map((window) => (
              <Choice
                key={window}
                label={window}
                on={o.window === window}
                press={() => {
                  set({ ...o, window });
                  pick(false);
                }}
              />
            ))}
          </View>
        </Modal>
      )}
      {draft && (
        <DiscoveryBottomSheet
          visible
          onClose={() => edit(null)}
          title="Filters"
          statusBarTranslucent
          padBottomToSafeArea
          rootStyle={{ flex: 1, justifyContent: 'flex-end' }}
          backdropStyle={[StyleSheet.absoluteFill, { backgroundColor: tint.backdrop }]}
          sheetStyle={s.sheet}
          titleStyle={s.title}
          grabberStyle={s.grabber}
        >
          <ScrollView>
            <Text style={s.group}>Asset class</Text>
            <View style={s.wrap}>
              {(Object.keys(classes) as Filters['asset'][]).map((asset) => (
                <Choice
                  key={asset}
                  label={classes[asset]}
                  on={draft.asset === asset}
                  press={() => edit({ ...draft, asset })}
                />
              ))}
            </View>
            <Text style={s.group}>Direction</Text>
            <View style={s.wrap}>
              {(['Both', 'Gainers', 'Losers'] as const).map((direction) => (
                <Choice
                  key={direction}
                  label={direction}
                  on={draft.direction === direction}
                  press={() => edit({ ...draft, direction })}
                />
              ))}
            </View>
            <Text style={s.group}>Minimum volume · {o.window}</Text>
            <View style={s.wrap}>
              {[0, 10000, 100000, 1000000].map((minimum, i) => (
                <Choice
                  key={minimum}
                  label={['Any', '$10K', '$100K', '$1M'][i]}
                  on={draft.minimum === minimum}
                  press={() => edit({ ...draft, minimum })}
                />
              ))}
            </View>
          </ScrollView>
          <View style={[s.row, { marginTop: 24, gap: 16 }]}>
            <Pressable accessibilityRole="button" onPress={() => edit(defaults)}>
              <Text style={s.link}>Clear</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => edit(null)}>
              <Text style={s.link}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={s.apply}
              onPress={() => {
                set({ ...o, filters: draft });
                edit(null);
              }}
            >
              <Text style={{ color: c.screen, fontWeight: '700' }}>Apply</Text>
            </Pressable>
          </View>
        </DiscoveryBottomSheet>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.screen },
  row: { flexDirection: 'row', alignItems: 'center' },
  header: { justifyContent: 'space-between', paddingHorizontal: 14, height: 56 },
  title: { fontSize: 18, color: c.text, fontWeight: '700' },
  tools: { gap: 6, marginHorizontal: 10, height: 48 },
  tabs: { flex: 1, padding: 3, backgroundColor: c.surface, borderRadius: 12 },
  choice: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 35,
    paddingHorizontal: 5,
    borderRadius: 9,
  },
  on: { backgroundColor: c.surfaceLift },
  caption: { color: c.textDim, fontSize: 12, fontWeight: '500' },
  selected: { color: c.text, fontSize: 12, fontWeight: '700' },
  control: {
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: c.surface,
    minWidth: 38,
    height: 40,
    paddingHorizontal: 7,
    borderRadius: 12,
  },
  count: {
    position: 'absolute',
    top: -4,
    right: -3,
    backgroundColor: c.accent,
    color: c.screen,
    paddingHorizontal: 4,
    borderRadius: 8,
    fontSize: 11,
  },
  search: {
    marginHorizontal: 10,
    marginVertical: 7,
    gap: 9,
    paddingHorizontal: 12,
    height: 42,
    backgroundColor: c.surface,
    borderRadius: 12,
  },
  field: { flex: 1, minWidth: 0, fontSize: 14, color: c.text },
  summary: { paddingHorizontal: 14, justifyContent: 'space-between', minHeight: 30 },
  link: { fontWeight: '600', color: c.accent, fontSize: 13, paddingVertical: 9 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
  menu: {
    position: 'absolute',
    right: 54,
    width: 100,
    padding: 6,
    borderRadius: 14,
    backgroundColor: c.surfaceRaised,
    borderColor: c.border,
    borderWidth: 1,
  },
  sheet: {
    maxHeight: '92%',
    backgroundColor: c.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
  },
  group: { color: c.textDim, fontSize: 13, marginTop: 20, marginBottom: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  grabber: {
    alignSelf: 'center',
    backgroundColor: c.border,
    borderRadius: 5,
    height: 4,
    width: 38,
    marginBottom: 12,
  },
  apply: { flex: 1, borderRadius: 12, backgroundColor: c.accent, alignItems: 'center', padding: 14 },
});
