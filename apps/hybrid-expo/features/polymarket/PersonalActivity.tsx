import { useIsFocused } from '@react-navigation/native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { usePolymarketPortfolioData } from '@/features/portfolio/polymarket/usePolymarketPortfolioData';
import { usePolymarketWallet, type PolymarketWallet } from '@/hooks/usePolymarketWallet';
import { tokens } from '@/theme';
import { Control, s } from './CivicFeed';
import type { PersonalScope } from './catalog/following';
import { personalRows, readActivityEvents, savedActivity, walletActivity, type PersonalItem } from './catalog/personalActivity';
import { getPolymarketInspectionHref } from './polymarket.navigation';
import { matchesOwner } from './operationRecovery';
import { useWatchlist } from './WatchSave';

type Props = { scope: PersonalScope; remember: (trigger: RefObject<View | null>) => void };

function ActivityLink({ row, remember }: Pick<Props, 'remember'> & {
  row: ReturnType<typeof personalRows>['rows'][number];
}) {
  const router = useRouter();
  const ref = useRef<View>(null);
  return <Pressable ref={ref} accessibilityRole="button" style={s.control}
    onPress={() => { remember(ref); router.push(getPolymarketInspectionHref(row.target)); }}>
    <Text style={s.label}>{row.title}</Text>
    <Text style={s.action}>{row.kind === 'Saved events' ? row.hint : [row.label, row.hint].filter(Boolean).join('   ')}</Text>
  </Pressable>;
}

type Read = Awaited<ReturnType<typeof readActivityEvents>>;
export function ActivityRows({ items, scope, remember, source }: Props & { items: PersonalItem[]; source: string }) {
  const [details, set] = useState<Read>();
  const [failed, fail] = useState(false);
  const [pending, loading] = useState(true);
  const [attempt, retry] = useState(0);
  // A size update or partial fill does not require another public catalog
  // lookup. Do revalidate when a condition, event or saved side changes.
  const identity = JSON.stringify(items.map(({ condition, asset, target }) => ({ condition, asset, target })));
  useFocusEffect(useCallback(() => {
    void attempt;
    if (identity === '[]') return;
    const ctrl = new AbortController();
    loading(true);
    fail(false);
    void readActivityEvents(JSON.parse(identity), ctrl.signal).then(next => {
      if (!ctrl.signal.aborted) set(next);
    }).catch(() => { if (!ctrl.signal.aborted) fail(true); })
      .finally(() => { if (!ctrl.signal.aborted) loading(false); });
    return () => ctrl.abort();
  }, [identity, attempt]));
  if (!items.length) return null;
  const result = details && personalRows(items, scope, details);
  const kinds = new Set(result?.rows.map(row => row.kind));
  return <>
    {pending && <ActivityIndicator color={tokens.colors.accent} accessibilityLabel={'Loading ' + source} />}
    {failed && result && <Text style={s.meta}>Showing last available market details.</Text>}
    {!pending && (failed || result?.incomplete) &&
      <Control label={'Some ' + source + ' unavailable. Retry'} press={() => retry(n => n + 1)} />}
    {[...kinds].map(kind => <View key={kind} style={s.block}>
      <Text accessibilityRole="header" style={s.title}>{kind}</Text>
      {result?.rows.filter(row => row.kind === kind).map(row => <ActivityLink key={row.key} {...{ row, remember }} />)}
    </View>)}
  </>;
}

function Portfolio({ poly, walletScopedKey, ...props }: Props & { poly: PolymarketWallet; walletScopedKey: string }) {
  const focused = useIsFocused();
  const { portfolio, openOrders, positionsFresh, ordersKnown, ordersFresh, activityFreshness, loadPortfolio } =
    usePolymarketPortfolioData({ poly, walletScopedKey, isEnabled: true, suspended: !focused, accountOverview: true });
  const stale = !positionsFresh || !ordersFresh || activityFreshness.stale;
  const items = walletActivity(poly.tradingAddress!, portfolio, ordersKnown ? openOrders : []);
  return <>
    {activityFreshness.loading && <ActivityIndicator color={tokens.colors.accent} accessibilityLabel="Refreshing portfolio" />}
    {stale && items.length > 0 && <Text style={s.meta}>Last known positions and orders may be stale.</Text>}
    {stale && !activityFreshness.loading && <Control label="Couldn’t verify portfolio. Retry" press={() => void loadPortfolio()} />}
    {portfolio?.summary.totalsPartial && <Text style={s.meta}>Only some holdings were returned.</Text>}
    <ActivityRows {...props} source="positions and orders" items={items} />
  </>;
}

// Only mount the shared account reader for a ready session owned by this
// signer. Losing the signer also drops every account-backed row immediately.
export function PersonalActivity({ wallet, ...props }: Props & { wallet: string }) {
  const poly = usePolymarketWallet();
  const router = useRouter();
  const list = useWatchlist(wallet);
  const owner = wallet.toLowerCase();
  const key = owner + ':' + poly.polygonAddress + ':' + poly.tradingAddress;
  const connected = poly.isReady && !!poly.tradingAddress && poly.signer?.descriptor.address.toLowerCase() === owner &&
    poly.polygonAddress?.toLowerCase() === owner && !!poly.client &&
    matchesOwner(poly.client, { signer: owner, wallet: poly.tradingAddress });
  return <>
    {connected && <Portfolio key={key} {...props} poly={poly} walletScopedKey={key} />}
    {list.loading && <ActivityIndicator color={tokens.colors.accent} accessibilityLabel="Reading saved markets" />}
    {list.failed && !list.loading && <Control label="Couldn’t refresh saved markets. Retry" press={list.refresh} />}
    {list.failed && !!list.items?.length && <Text style={s.meta}>Saved markets may be stale.</Text>}
    <ActivityRows {...props} source="saved markets" items={savedActivity(list.items ?? [])} />
    {props.scope === 'Discover' && list.items?.map(item => item.kind === 'rolling' &&
      <Control key={item.series.slug} label={'Saved series   ' + item.title} press={() =>
        router.push({ pathname: '/markets/polymarket/updown', params: { seriesSlug: item.series.slug } })} />)}
  </>;
}
