import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect, useNavigationContainerRef, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  AccessibilityInfo, BackHandler, findNodeHandle, Pressable, RefreshControl, ScrollView,
  StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import { AppProfileButton } from '@/components/AppProfileButton';
import { AppTopBarLogo } from '@/components/AppTopBar';
import { semantic, tokens } from '@/theme';
import { destinations, nearestAnchor, type Destination, type useNavigationSession } from './navigationSession';

import type { Category } from './catalog/moreDirectory';
import type { Model } from './updatesDigest';

type Navigation = ReturnType<typeof useNavigationSession>;
const PROFILE = { pathname: '/', params: { openApp: 'polymarket' } } as const;

function useProfileOpen(session: Navigation) {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const pending = useRef(false);
  const opened = useRef(false);
  const { destination, moreCategory } = session;

  const launch = useCallback(() => {
    if (opened.current) return;
    if (!navigation.isReady()) {
      pending.current = true;
      return;
    }
    pending.current = false;
    try {
      router.push(PROFILE);
      opened.current = true;
    } catch {
      opened.current = false;
    }
  }, [navigation, router]);

  useEffect(() => {
    pending.current = false;
    opened.current = false;
  }, [destination, moreCategory]);

  useEffect(() => {
    const flush = () => { if (pending.current) launch(); };
    const stop = navigation.addListener('ready', flush);
    flush();
    return stop;
  }, [launch, navigation]);

  useFocusEffect(useCallback(() => {
    opened.current = false;
    return () => { pending.current = false; };
  }, []));

  return launch;
}

export function useBrowseBack(
  enabled: boolean, session: Navigation, dismissSheet: () => boolean, updates?: Pick<Model, 'back'>,
) {
  const router = useRouter();
  const returnTarget = useRef<RefObject<View | null> | null>(null);
  const tabs = useRef(new Map<string, View>());
  const leaguesRef = useRef<View>(null);
  const leagueCards = useRef(new Map<string, View>());
  const leagueInvoker = useRef<string | null>(null);
  const pendingFocus = useRef<{ tab: Destination; returnToLeagues: boolean } | null>(null);
  const { back, state: { league, category }, destination, leagueOrigin } = session;
  const recover = updates?.back;
  const onBack = useCallback(() => {
    if (recover?.() || dismissSheet()) return true;
    pendingFocus.current = {
      tab: category ? 'More' : league ? leagueOrigin ?? destination : 'Discover',
      returnToLeagues: Boolean(league),
    };
    if (back()) return true;
    pendingFocus.current = null;
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
    return true;
  }, [back, category, destination, dismissSheet, league, leagueOrigin, recover, router]);

  // A league drill-down remounts the list. Resolve the invoking card from the
  // restored page after commit, never from the old native view.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || pending.tab !== destination) return;
    pendingFocus.current = null;
    const card = leagueInvoker.current;
    const target = pending.returnToLeagues
      ? (card && leagueCards.current.get(card)) || leaguesRef.current
      : null;
    const tag = findNodeHandle(target ?? tabs.current.get(destination) ?? null);
    if (tag) requestAnimationFrame(() => AccessibilityInfo.setAccessibilityFocus(tag));
  }, [destination, league, category]);

  // Rebind the handler without treating a sheet change as the screen gaining focus.
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => listener.remove();
  }, [enabled, onBack]));
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    const target = returnTarget.current;
    returnTarget.current = null;
    if (target) requestAnimationFrame(() => {
      const tag = findNodeHandle(target.current);
      if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
    });
  }, [enabled]));

  const remember = useCallback((target: RefObject<View | null>) => {
    returnTarget.current = target;
  }, []);
  return { onBack, tabs, remember, leaguesRef, leagueCards, leagueInvoker };
}

export function BrowseHeader({
  session, onBack, tabs, connected, onSearch, searchRef, title, pins = [], onWatch, watchRef, updates,
}: {
  updates?: ReactNode;
  session: Navigation;
  onBack: () => void;
  tabs: RefObject<Map<string, View>>;
  connected: boolean;
  onSearch: () => void;
  searchRef: RefObject<View | null>;
  onWatch: () => void;
  watchRef: RefObject<View | null>;
  title?: string;
  pins?: { id: Category; label: string }[];
}) {
  const openProfile = useProfileOpen(session);
  const { width, fontScale } = useWindowDimensions();
  const { destination, select } = session;
  const category = session.state.category;
  const selected = destination === 'More' && pins.some(pin => pin.id === category) ? category! : destination;
  const rail = useRef<ScrollView>(null);
  const positions = useRef(new Map<string, number>());
  const reveal = useCallback(() => {
    const x = positions.current.get(selected);
    if (x != null) rail.current?.scrollTo({ x: Math.max(0, x - width / 3), animated: false });
  }, [selected, width]);
  useEffect(reveal, [reveal]);
  return (
    <>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={styles.control}>
          <MaterialIcons name="arrow-back" size={22} color={semantic.text.primary} />
        </Pressable>
        <View style={styles.brand}>
          {title ? <Text accessibilityRole="header" style={styles.title}>{title}</Text> : (
            <>
              <AppTopBarLogo logoHeight={28} />
              {width >= 244 + fontScale * 110 ? <Text style={styles.brandText}>Polymarket</Text> : null}
            </>
          )}
        </View>
        <Pressable
          ref={searchRef}
          accessibilityRole="button"
          accessibilityLabel="Search markets, teams, and leagues"
          onPress={onSearch}
          style={styles.control}
        >
          <MaterialIcons name="search" size={24} color={semantic.text.primary} />
        </Pressable>
        {updates}
        <Pressable ref={watchRef} accessibilityRole="button" accessibilityLabel="Watchlist"
          onPress={onWatch} style={styles.control}>
          <MaterialIcons name="bookmark-border" size={23} color={semantic.text.primary} />
        </Pressable>
        <AppProfileButton
          onPress={openProfile}
          connected={connected}
          label="Open Polymarket profile"
          hint="View your Polymarket account, picks, and winnings"
          backgroundColor={tokens.colors.accent}
          borderColor={tokens.colors.accent}
          iconColor={tokens.colors.backgroundDark}
        />
      </View>
      <ScrollView
        ref={rail}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.rail}
        contentContainerStyle={styles.tabs}
        accessibilityRole="tablist"
        accessibilityLabel="Destinations"
      >
        {destinations.flatMap(name => {
          const tab = { id: name, label: name, press: () => name === 'More' && (destination === 'More' || pins.some(pin => pin.id === session.moreCategory)) ? session.openCategory() : select(name) };
          return name === 'Discover' ? [tab, ...pins.map(pin => ({ ...pin, press: () => session.openCategory(pin.id) }))] : [tab];
        }).map(({ id: name, label, press }) => {
          const active = selected === name;
          return (
            <Pressable
              key={name}
              ref={node => { if (node) tabs.current.set(name, node); else tabs.current.delete(name); }}
              onLayout={event => {
                positions.current.set(name, event.nativeEvent.layout.x);
                if (active) reveal();
              }}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              onPress={press}
              style={[styles.tab, active && styles.active]}
            >
              <Text style={[styles.label, active && styles.selected]}>{label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </>
  );
}

export type BrowseRow = { id: string; content: ReactNode };

// The SDK preview is bounded. Measuring actual cards allows restoration at any
// font size, even when another event has been inserted above the old viewport.
export function BrowseRows({ rows, session, bottom, onRefresh, refreshing }: {
  rows: BrowseRow[];
  session: Navigation;
  bottom: number;
  onRefresh?: () => void;
  refreshing: boolean;
}) {
  const { state, update } = session;
  const scroll = useRef<ScrollView>(null);
  const yById = useRef(new Map<string, number>());
  const ids = rows.map(row => row.id);
  const anchor = ids[nearestAnchor(ids, state.anchorId, state.anchorIndex)];
  const remember = (y: number) => {
    const scrollY = Math.max(0, y);
    let anchorIndex = 0;
    for (let i = 0; i < ids.length; i++) {
      if ((yById.current.get(ids[i]) ?? Infinity) <= scrollY) anchorIndex = i;
    }
    const anchorId = ids[anchorIndex] ?? null;
    update({ scrollY, anchorId, anchorIndex, anchorOffset: scrollY - (yById.current.get(anchorId) ?? 0) });
  };
  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={{ paddingBottom: bottom + 16 }}
      showsVerticalScrollIndicator={false}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tokens.colors.accent} /> : undefined}
      scrollEventThrottle={120}
      onScroll={event => remember(event.nativeEvent.contentOffset.y)}
    >
      {rows.map(({ id, content }) => (
        <View
          key={id}
          onLayout={event => {
            const y = event.nativeEvent.layout.y;
            yById.current.set(id, y);
            if (id === anchor && state.scrollY > 0) {
              scroll.current?.scrollTo({ y: y + (state.anchorId === id ? state.anchorOffset : 0), animated: false });
            }
          }}
        >
          {content}
        </View>
      ))}
    </ScrollView>
  );
}

export function BrowseCarousel({ ids, session, stride, children, pending }: {
  ids: string[];
  session: Navigation;
  stride: number;
  pending?: boolean;
  children: ReactNode;
}) {
  const { state, update } = session;
  const rail = useRef<ScrollView>(null);
  const index = nearestAnchor(ids, state.carouselId, state.carouselIndex);
  const id = ids[index];
  const restore = useCallback(() => {
    rail.current?.scrollTo({ x: index * stride, animated: false });
  }, [index, stride]);
  const waiting = pending && id !== state.carouselId;
  useEffect(() => {
    restore();
    if (id && !waiting) update({ carouselId: id, carouselIndex: index });
  }, [restore, id, index, update, waiting]);
  const show = (i: number) => update({ carouselIndex: i, carouselId: ids[i] });
  return (
    <>
      <ScrollView
        ref={rail}
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={stride}
        contentContainerStyle={styles.carousel}
        onContentSizeChange={restore}
        onMomentumScrollEnd={event => {
          show(nearestAnchor(ids, null, Math.round(event.nativeEvent.contentOffset.x / stride)));
        }}
      >
        {children}
      </ScrollView>
      {ids.length > 1 && (
        <View style={styles.indicators}>
          {ids.map((key, i) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected: index === i }}
              accessibilityLabel={'Show featured market ' + (i + 1) + ' of ' + ids.length}
              style={styles.control}
              onPress={() => show(i)}
            >
              <View style={[styles.segment, index === i && styles.highlight]} />
            </Pressable>
          ))}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingLeft: 4, paddingRight: 16 },
  control: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  brand: { flex: 1, flexDirection: 'row', gap: 10, alignItems: 'center' },
  title: { color: semantic.text.primary, fontSize: 16, fontWeight: '700', flexShrink: 1 },
  brandText: { color: semantic.text.dim, fontWeight: '600', fontSize: 15, flexShrink: 1 },
  rail: { flexGrow: 0, marginHorizontal: 12, backgroundColor: tokens.colors.ground, borderRadius: 6 },
  tabs: { minWidth: '100%', padding: 2 },
  tab: { minHeight: 44, minWidth: 44, flexGrow: 1, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
  active: { backgroundColor: semantic.background.lift },
  label: { color: semantic.text.dim, fontSize: 14, fontWeight: '500' },
  selected: { color: semantic.text.primary, fontWeight: '700' },
  indicators: { flexDirection: 'row', justifyContent: 'center' },
  segment: { width: 26, height: 4, borderRadius: 2, backgroundColor: tokens.colors.borderMuted },
  highlight: { backgroundColor: tokens.colors.accent },
  carousel: { paddingHorizontal: 16, gap: 10 },
});
