import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Motion, {
  FadeIn,
  LinearTransition,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
} from 'react-native-reanimated';
import { phoenixCash } from '../phoenix-cash';
import { assetOwnership, spotProjection } from '../asset-ownership';
import type { WalletProfileLauncher } from '@/features/perps/profile/launcher';
import { useCallback, useState, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import { SOLANA_MARK_SVG } from './ChainMarks';
import { SvgXml } from 'react-native-svg';
import type { Holding, WalletHoldings, WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import {
  METEORA_MARK_SVG,
  PACIFICA_MARK_SVG,
  PHOENIX_MARK_SVG,
  POLYMARKET_MARK_SVG,
} from '@/features/home/marketBrandAssets';
import { type WalletProtocolId as Id, WALLET_PROTOCOL_IDS } from '../wallet.types';
import type { UseWalletSummaryResult } from '../useWalletSummary';
import type { MovePrefill } from '../move-prefill';
import { appSummaryLines } from '../wallet-portfolio.rows';
import { useMeteoraPositions } from '../app-view/useMeteoraPositions';
import { useMeteoraPoolsMeta, useMeteoraSplitDetails } from '../app-view/useMeteoraPoolsMeta';
import { PolymarketAppView } from '../app-view/PolymarketAppView';
import SegmentedControl from '@/components/ui/SegmentedControl';
import { useAssetTray, type AssetActions } from './AssetTray';
import type { AssetAllocation } from './HeldTokens';
import { AssetHoldings } from './AssetHoldings';
import { Link, h, usd, LiquidityCards } from '../app-view/HoldingCards';
import { PhoenixHoldingCards } from '../app-view/PhoenixHoldingCards';

const initialPage = { dust: false, count: 6 };
const names = {
  spot: 'Solana',
  phoenix: 'Phoenix',
  meteora: 'Meteora',
  pacifica: 'Pacifica',
  polymarket: 'Polymarket',
};
const marks = {
  spot: SOLANA_MARK_SVG,
  phoenix: PHOENIX_MARK_SVG,
  meteora: METEORA_MARK_SVG,
  pacifica: PACIFICA_MARK_SVG,
  polymarket: POLYMARKET_MARK_SVG,
};
const colors = {
  spot: '#06D6A0',
  phoenix: '#ff995b',
  meteora: '#9d89ff',
  pacifica: c.positive,
  polymarket: '#5b9aff',
};
const assetColors: Record<string, string> = {
  SOL: '#a991ff',
  USDC: '#58aaff',
  pUSD: '#55d8ef',
  JUP: '#00d6ad',
};
function assetColor(symbol: string | null, key: string) {
  const hash = [...key].reduce((h, c) => (31 * h + c.charCodeAt(0)) >>> 0, 0);
  return assetColors[symbol ?? ''] ?? ['#f78ead', '#77d6be', '#ebaa62'][hash % 3];
}

function staleLabel(at: number | null) {
  const date = typeof at === 'number' && at > 0 ? new Date(at) : null;
  return date && date.getTime() > 0 ? 'Stale · ' + date.toLocaleString() : 'Stale';
}

type Props = {
  profile: WalletProfileLauncher;
  active: boolean;
  detailEpoch: number;
  assetActions: AssetActions;
  viewport?: number;
  scroll?: SharedValue<number>;
  headingTop?: SharedValue<number>;
  isCurrent?: () => boolean;
  onLensChange?: () => void;
  revealRow?: (top: number) => void;
  reset?: boolean;
  resolving?: boolean;
  sources?: import('../wallet.types').WalletSourcesState;
  solana: string | null;
  evm: string | null;
  summaryState: UseWalletSummaryResult;
  holdings: WalletHoldings | null;
  hidden: boolean;
  onSelectApp: (id: Id) => void;
  onOpenMove: (p: MovePrefill) => void;
  onToggle: () => void;
  renderTokens?: (
    items: Holding[],
    open?: (item: Holding) => void,
    allocation?: AssetAllocation,
  ) => ReactNode;
  onToken: (item: Holding) => void;
  onFocus?: (id: Id | null) => void;
  holdingsInView?: boolean;
  holdingsLoading?: boolean;
  holdingsError?: string | null;
};
type Preview = { label: string; value: number | null };
function ProtocolPreview({
  rows,
  scroll,
  headingTop,
}: {
  rows: Preview[];
  scroll: SharedValue<number>;
  headingTop: SharedValue<number>;
}) {
  const reduced = useReducedMotion();
  const count = rows.length;
  const animation = useAnimatedStyle(() => {
    const ratio = scroll.value / Math.max(1, headingTop.value);
    const reveal = reduced ? Number(ratio >= 1) : Math.min(1, Math.max(0, (ratio - 0.19) / 0.81));
    return { height: 26 * count * reveal, opacity: reveal };
  });
  return (
    <Motion.View
      pointerEvents="none"
      aria-hidden
      style={[{ overflow: 'hidden', paddingLeft: 46 }, animation]}
    >
      {rows.map(({ label, value }, i) => (
        <View key={i} style={[h.row, { height: 26, flexWrap: 'nowrap' }]}>
          <Text numberOfLines={1} style={[h.note, { flex: 1 }]}>
            {label}
          </Text>
          <Text style={h.note}>{usd(value)}</Text>
        </View>
      ))}
    </Motion.View>
  );
}
// A missing position or valuation cannot be repaired by reloading mint facts.
// assetOwnership remains responsible for exact amounts and reconciliation.
function splitPools(positions: WalletMeteoraPosition[], pools: readonly string[]) {
  const seen = new Set<string>();
  const required = new Set<string>();
  for (const { address, poolAddress, balances } of positions) {
    if (!address || seen.has(address) || !poolAddress || !balances) return [];
    for (const leg of [balances.x, balances.y]) {
      if (!leg?.amount || leg.usd == null || !Number.isFinite(leg.usd) || leg.usd < 0) return [];
    }
    seen.add(address);
    required.add(poolAddress);
  }
  return required.size === pools.length && pools.every((pool) => required.delete(pool)) ? pools : [];
}

export function useHoldings(props: Props) {
  const {
    profile,
    active,
    solana,
    evm,
    summaryState: { summary, loading, error, retry },
    holdings,
    hidden,
    onFocus,
    onOpenMove,
    onSelectApp,
    onToggle,
    renderTokens,
    holdingsInView = false,
    holdingsLoading = false,
    holdingsError = null,
  } = props;
  const [expanded, expand] = useState<Id | null>(null);
  const [lens, setLens] = useState<'protocol' | 'asset'>('protocol');
  const [page, setPage] = useState(initialPage);
  const [pinned, pin] = useState<string | null>(null);
  const [preview, glide] = useState<string | null>(null);
  const focus = hidden ? null : (preview ?? pinned);
  const longPress = useRef(false);
  const barLayouts = useRef(new Map<string, { x: number; width: number }>());
  const lp = useMeteoraPositions(
    active && !hidden && (expanded === 'meteora' || lens === 'asset') ? solana : null,
    true,
  );
  const meta = useMeteoraPoolsMeta(
    active && !hidden && lens === 'protocol' && expanded === 'meteora'
      ? (lp.positions ?? []).map((position) => position.poolAddress) : [],
  );
  const identity = JSON.stringify([solana, evm]);
  useEffect(() => {
    expand(null);
    setLens('protocol');
    setPage(initialPage);
    pin(null);
    glide(null);
  }, [identity]);
  useEffect(() => {
    if (props.reset) {
      expand(null);
      setLens('protocol');
      setPage(initialPage);
      pin(null);
      glide(null);
    }
  }, [props.reset]);
  const event = useRef(onFocus);
  event.current = onFocus;
  useEffect(() => {
    event.current?.(lens === 'protocol' ? (focus as Id | null) : null);
  }, [focus, lens]);
  const apps = summary?.apps;
  const lines = summary ? appSummaryLines(summary) : {};
  const spot = lens === 'protocol' ? spotProjection(apps?.spot, holdings) : null;
  const tokens = spot && Array.from(spot.values, ([item, valueUsd]) => ({ ...item, valueUsd }));
  const spotCount = holdings?.items.length ?? apps?.spot.summary?.tokenCount ?? 0;
  const previewCount = (props.viewport ?? 0) >= 586 ? 2 : (props.viewport ?? 0) >= 482 ? 1 : 0;
  function previewRows(id: Id): Preview[] {
    if (!previewCount || hidden || apps?.[id].status !== 'ok') return [];
    if (id === 'spot')
      return (apps.spot.summary?.tokens ?? [])
        .slice(0, previewCount)
        .map((t) => ({ label: t.symbol ?? t.mint, value: t.valueUsd }));
    if (id === 'meteora')
      return (apps.meteora.summary?.pools ?? [])
        .slice(0, previewCount)
        .map((t) => ({ label: t.name, value: t.valueUsd }));
    if (id === 'phoenix')
      return (apps.phoenix.summary?.positions ?? [])
        .slice(0, previewCount)
        .map((t) => ({ label: t.symbol + ' · P&L', value: t.unrealizedPnlUsd }));
    if (id === 'polymarket' && apps.polymarket.summary)
      return [
        { label: 'Cash', value: apps.polymarket.summary.cashUsd },
        { label: 'Open positions', value: apps.polymarket.summary.openPositionsValueUsd },
      ].slice(0, previewCount);
    return [];
  }
  const reveal = useRef<Id | null>(null);
  const cancelReveal = useCallback(() => { reveal.current = null; }, []);
  const canInteract = () => active && props.isCurrent?.() !== false;
  // Describe the scoped summary before sorting the protocol rows by value.
  // The action locks also include detail failures and can't describe freshness.
  const notices: string[] = [];
  const rows = WALLET_PROTOCOL_IDS.filter((id) => id !== 'pacifica')
    .map((id) => {
      const app = apps?.[id];
      const source = props.sources?.[id];
      const resolving = id === 'polymarket' && props.resolving;
      const connected = (id === 'polymarket' ? evm : solana) && app?.status !== 'not_connected';
      let status: string | undefined;
      if (app && connected && !resolving) {
        if (source?.status === 'stale') status = staleLabel(source.resolvedAt);
        else if (source?.status === 'failed' || app.status === 'unavailable') status = 'Unavailable';
        if (status) notices.push(`${names[id]} ${status[0].toLowerCase()}${status.slice(1)}`);
      }
      const unknown =
        id === 'spot' && spotCount > 0 && !app?.valueUsd && !(tokens ?? holdings?.items)?.some((i) => i.valueUsd !== null);
      const value = app?.status === 'ok' && !unknown ? app.valueUsd : null;
      const text = resolving
        ? 'Resolving…'
        : !connected
          ? 'Not connected'
          : status ?? (id === 'spot' ? spotCount + ' tokens' : lines[id]);
      return { id, value, text, unknown };
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  // A failed summary affects every venue. Detail reads belong only to their own source.
  const stale = new Set<Id>(
    rows.filter(({ id }) => error || ['stale','failed'].includes(props.sources?.[id]?.status ?? '')).map(({ id }) => id),
  );
  if (holdingsError) stale.add('spot');
  if (lp.error || lp.updating) stale.add('meteora');
  const refreshing = new Set<Id>();
  const cash = phoenixCash(summary);
  const pnl = summary?.apps.phoenix.summary?.unrealizedPnlUsd;
  const wrongAccount = cash !== null && (!solana || summary?.solana !== solana);
  if (wrongAccount) stale.add('phoenix');
  for (const {id} of rows) if (loading || props.sources?.[id]?.status === 'loading') refreshing.add(id);
  if (props.resolving) refreshing.add('polymarket');
  if (holdingsLoading) refreshing.add('spot');
  if (lp.loading) refreshing.add('meteora');
  const retrySources = () => {
    retry();
    if (lp.error || lens === 'asset') lp.retry();
  };
  const venue = apps?.meteora;
  const overview = venue?.summary;
  const canSplit = active && !hidden && lens === 'asset' && !!solana && summary?.solana === solana &&
    venue?.status === 'ok' && !stale.has('meteora') && venue.valueUsd != null && !lp.hasMore &&
    overview && !overview.hasMore && overview.totalPools === overview.pools.length &&
    overview.pools.every((pool) => pool.poolAddress && pool.valueUsd != null);
  const split = useMeteoraSplitDetails(
    canSplit && lp.positions ? splitPools(lp.positions, overview.pools.map((pool) => pool.poolAddress!)) : [],
    identity,
  );
  const model =
    lens === 'asset' && summary
      ? assetOwnership(summary, holdings, lp.positions, split.meta, lp.hasMore, stale)
      : null;
  const { open, tray: assetTray } = useAssetTray({
    actions: props.assetActions,
    identity,
    assets: model?.assets ?? [],
    summary,
    holdings,
    items: holdings?.items ?? [],
    solana: props.assetActions.solanaConnected ? solana : null,
    evm,
    stale,
    refreshing,
    colors,
    hidden,
    openMove: onOpenMove,
    retry: retrySources,
  });
  const retriedFor = useRef<string | null>(null);
  const mismatch = model?.meteoraOutOfSync;
  const fallback =
    !summary && (error || stale.size)
      ? 'Could not load holdings · Retry'
      : error && !notices.length
        ? 'Incomplete or stale · Retry'
        : null;
  if (summary && solana) {
    if (holdingsError) notices.push('Solana token details unavailable');
    if (lp.error) notices.push('Meteora position details unavailable');
    else if (lp.updating) notices.push('Meteora positions updating…');
    else if (mismatch) notices.push('Meteora valuations differ');
    if (wrongAccount) notices.push('Phoenix account mismatch');
  }
  const retryBusy = loading || holdingsLoading || lp.loading;
  // Only a current button may retry. Consume it immediately, before the store
  // can render its loading state or a second press can start another detail read.
  const currentRetry = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    currentRetry.current = active && !retryBusy && (fallback || notices.length) ? retrySources : null;
    return () => { currentRetry.current = null; };
  });
  const retryHoldings = () => {
    if (currentRetry.current !== retrySources) return;
    currentRetry.current = null;
    retrySources();
  };
  const retryPositions = lp.retry;
  useEffect(() => {
    // One paired refresh per visit. Persistent differences stay explicitly unsplit.
    if (!active) return;
    if (lens !== 'asset' || hidden || !solana) {
      retriedFor.current = null;
    } else if (mismatch && !loading && !lp.loading && retriedFor.current !== identity) {
      retriedFor.current = identity;
      retry();
      retryPositions();
    }
  }, [active, lens, hidden, solana, identity, mismatch, loading, lp.loading, retry, retryPositions]);
  const segments = (
    model
      ? [
          ...model.assets.map(({ item }) => ({
            id: item.assetKey,
            name: item.symbol ?? item.mint,
            value: Number(item.valueUsd),
            color: assetColor(item.symbol, item.assetKey),
          })),
          ...model.residuals.map((r) => ({
            id: r.id,
            name: names[r.id],
            value: r.usd,
            // LP equity without a token split is a position in this lens.
            color: r.id === 'meteora' ? '#ff995b' : colors[r.id],
          })),
        ]
      : rows.map((r) => ({ ...r, name: names[r.id], color: colors[r.id] }))
  ).filter((r) => (r.value ?? 0) > 0);
  const highlight = segments.find((s) => s.id === focus);
  const total = segments.reduce((s, r) => s + (r.value ?? 0), 0);
  const toggle = (id: string) => pin(pinned === id ? null : id);
  const origin = useRef(0);
  const start = useRef({ x: 0, y: 0 });
  const width = useRef(0);
  const header = (
    <View style={{ backgroundColor: c.navy }}>
      <View style={h.row}>
        <Pressable
          ref={profile.heading}
          accessibilityRole="button"
          accessibilityLabel={holdingsInView ? 'Return to portfolio overview' : 'Show holdings list'}
          accessibilityState={{ expanded: holdingsInView }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          onPress={() => {
            if (!canInteract()) return;
            cancelReveal();
            onToggle();
          }}
        >
          <Text
            style={[
              h.label,
              { paddingVertical: 8, fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.2 },
            ]}
          >
            Holdings
          </Text>
          <MaterialIcons
            name={holdingsInView ? 'keyboard-arrow-down' : 'keyboard-arrow-up'}
            color={c.dim}
            size={20}
            accessible={false}
          />
        </Pressable>
        <SegmentedControl
          label="Holdings view"
          selectedColor="#FFD166"
          variant="compact"
          selectedKey={lens}
          onValueChange={(value) => {
            if ((value === 'protocol' || value === 'asset') && value !== lens && canInteract()) {
              cancelReveal();
              profile.release();
              props.onLensChange?.();
              setLens(value);
              setPage(initialPage);
              pin(null);
              glide(null);
              expand(null);
            }
          }}
          options={[
            { key: 'protocol', label: 'By protocol' },
            { key: 'asset', label: 'By asset' },
          ]}
        />
      </View>
      {!!total && !hidden && (
        <View
          style={{ flexDirection: 'row', height: 32 }}
          onLayout={(e) => {
            width.current = e.nativeEvent.layout.width;
          }}
          onStartShouldSetResponderCapture={(e) => {
            longPress.current = false;
            start.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
            return false;
          }}
          onMoveShouldSetResponderCapture={(e) =>
            Math.abs(e.nativeEvent.pageX - start.current.x) >
            Math.max(5, Math.abs(e.nativeEvent.pageY - start.current.y))
          }
          onResponderMove={(e) => {
            const position = Math.max(
              0,
              Math.min(width.current, e.nativeEvent.pageX - start.current.x + origin.current),
            );
            if (segments.every(({ id }) => barLayouts.current.has(id))) {
              glide(
                segments.find(({ id }) => {
                  const box = barLayouts.current.get(id)!;
                  return position <= box.x + box.width;
                })?.id ?? null,
              );
              return;
            }
            let x = (position / width.current) * total;
            glide(segments.find((s) => (x -= s.value ?? 0) <= 0)?.id ?? null);
          }}
          onResponderRelease={() => glide(null)}
          onResponderTerminate={() => glide(null)}
        >
          {segments.map(({ id, value, name, color }) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={name + ' ' + (((value ?? 0) / total) * 100).toFixed(1) + '% of known value'}
              accessibilityState={{ selected: id === pinned }}
              onLayout={({ nativeEvent: { layout } }) => barLayouts.current.set(id, layout)}
              delayLongPress={230}
              onLongPress={() => {
                longPress.current = true;
                glide(id);
              }}
              onPressOut={() => {
                if (longPress.current) glide(null);
              }}
              onPress={() => {
                if (!longPress.current) toggle(id);
                longPress.current = false;
              }}
              onPressIn={(e) => {
                longPress.current = false;
                const layout = barLayouts.current.get(id);
                if (layout) {
                  origin.current = e.nativeEvent.locationX + layout.x;
                  return;
                }
                origin.current =
                  e.nativeEvent.locationX +
                  (segments
                    .slice(
                      0,
                      segments.findIndex((s) => s.id === id),
                    )
                    .reduce((sum, s) => sum + (s.value ?? 0), 0) /
                    total) *
                    width.current;
              }}
              style={{ flex: value ?? 0, minWidth: 9, justifyContent: 'center' }}
            >
              <View
                pointerEvents="none"
                style={{
                  marginHorizontal: 1,
                  height: focus === id ? 17 : 12,
                  borderRadius: 4,
                  backgroundColor: color,
                  opacity: focus && focus !== id ? 0.42 : 1,
                }}
              />
              {focus === id && (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: 2,
                    alignSelf: 'center',
                    width: 6,
                    height: 6,
                    backgroundColor: color,
                    transform: [{ rotate: '45deg' }],
                  }}
                />
              )}
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
  function profileLinks(orderCount?: number) {
    const count = orderCount === undefined ? '' : ' (' + orderCount + ')';
    return (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 20 }}>
        {(['positions', 'orders'] as const).map((entry) => (
          <Pressable
            key={entry}
            ref={profile[entry]}
            accessibilityRole="button"
            accessibilityLabel={entry === 'positions' ? 'Phoenix positions' : 'Phoenix open orders' + count}
            onPress={() => profile.open(entry)}
            style={({ pressed }) => [styles.profileLink, pressed && { opacity: 0.6 }]}
          >
            <Text style={h.link}>{entry === 'positions' ? 'Positions ↗' : 'Open orders' + count + ' ↗'}</Text>
          </Pressable>
        ))}
      </View>
    );
  }
  function slot(id: Id) {
    const locked = stale.has(id) || apps?.[id]?.status !== 'ok';
    return (
      <View key={identity + id} style={{ gap: 9, paddingHorizontal: 7 }}>
        {lens === 'protocol' &&
          !hidden &&
          id === 'spot' &&
          (holdings && renderTokens ? (
            renderTokens(tokens ?? [], props.onToken)
          ) : (
            <Text style={h.note}>Token details unavailable</Text>
          ))}
        {lens === 'protocol' && !hidden && id === 'polymarket' && !!evm && (
          <PolymarketAppView compact solana={solana} evm={evm} onOpenMove={onOpenMove} />
        )}
        {lens === 'protocol' && !hidden && id === 'phoenix' && (
          solana && props.assetActions.solanaConnected ? (
            <>
              <Text style={h.note}>
                Available USDC {usd(cash)} · Unrealized P&amp;L{' '}
                {pnl != null && pnl > 0 ? '+' : ''}{usd(pnl)}
              </Text>
              <PhoenixHoldingCards
                solana={solana}
                session={props.assetActions.owner}
                active={props.assetActions.active && !props.assetActions.selection}
                epoch={props.detailEpoch}
                profile={profile}
                links={profileLinks}
                canMove={!locked && !refreshing.has('phoenix') && cash !== null && cash > 0}
                move={() => onOpenMove({ from: 'phoenix' })}
              />
            </>
          ) : profileLinks()
        )}
        {lens === 'protocol' && !hidden && id === 'meteora' && (
          <LiquidityCards
            read={lp}
            meta={meta}
            locked={locked}
            fees={apps?.meteora.summary?.unclaimedFeesUsd ?? null}
          />
        )}
        {lens === 'protocol' && !hidden && id !== 'phoenix' && (
          <Link press={() => onSelectApp(id)}>
            {'Open ' +
              names[id] +
              (id === 'pacifica'
                ? ' · Exit'
                : id === 'meteora'
                  ? ' · Recent positions'
                  : id === 'spot'
                    ? ''
                    : ' · Orders') +
              ' ↗'}
          </Link>
        )}
      </View>
    );
  }
  const body = (
    <Motion.View
      key={identity + lens}
      entering={FadeIn.duration(210).reduceMotion(ReduceMotion.System)}
      layout={LinearTransition.duration(220).reduceMotion(ReduceMotion.System)}
    >
      {(loading || holdingsLoading) && <Text style={h.note}>Updating holdings…</Text>}
      {(fallback || notices.length > 0) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {notices.length > 0 && (
            <View style={{ flex: 1, gap: 2 }}>
              {notices.map((notice) => <Text key={notice} style={h.note}>{notice}</Text>)}
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={fallback ?? 'Retry holdings'}
            accessibilityState={{ disabled: retryBusy }}
            disabled={retryBusy}
            onPress={retryHoldings}
            style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', maxWidth: notices.length ? '40%' : '100%' }}
          >
            <Text style={[h.link, retryBusy && { color: c.dim }]}>{fallback ?? 'Retry'}</Text>
          </Pressable>
        </View>
      )}
      {!summary && !loading && !holdingsLoading && !error && !holdingsError && (
        <Text style={h.note}>Connect a wallet to view holdings</Text>
      )}
      {!active ? null : lens === 'asset' && !!(solana || evm) && !!summary ? (
        <AssetHoldings
          profile={profile}
          summary={summary}
          model={model}
          poolDetails={canSplit && lp.loading && !lp.positions ? { state: 'loading' } : split.status}
          focus={focus}
          toggle={toggle}
          truncated={lp.hasMore}
          refreshing={refreshing}
          hidden={hidden}
          renderTokens={(items, open) => renderTokens?.(items, open, { focus, toggle, page, setPage })}
          onAsset={open}
          onOpenApp={onSelectApp}
          onRetry={retrySources}
        />
      ) : lens === 'asset' ? null : (
        rows.map(({ id, value, text, unknown }) => {
          // Profile can establish its own connection and read V2 even when
          // the entire Wallet summary is unavailable.
          if (!summary && id !== 'phoenix') return null;
          const open = expanded === id;
          const previews = open ? [] : previewRows(id);
          const toggleRow = () => {
            if (!canInteract()) return;
            profile.release();
            reveal.current = open ? null : id;
            expand(open ? null : id);
          };
          return (
            <View
              key={id}
              onLayout={(e) => {
                if (reveal.current === id && open && canInteract()) {
                  reveal.current = null;
                  props.revealRow?.(e.nativeEvent.layout.y);
                }
              }}
              style={[
                styles.group,
                open && { backgroundColor: c.card },
                focus === id && { backgroundColor: colors[id] + '22' },
              ]}
            >
              <View style={[h.row, { flexWrap: 'nowrap' }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={toggleRow}
                  style={[styles.expand]}
                >
                  <View style={[styles.mark, id === 'polymarket' && { backgroundColor: '#F5FAFC' }]}>
                    <SvgXml xml={marks[id]} width={25} height={25} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[h.label, focus === id && { color: colors[id] }]}>{names[id]}</Text>
                    {!hidden && <Text style={h.note}>{text}</Text>}
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: pinned === id }}
                  disabled={hidden || !total || !value}
                  onPress={() => toggle(id)}
                  style={{ alignItems: 'flex-end', maxWidth: '45%', paddingVertical: 6 }}
                >
                  <Text style={h.label}>{hidden ? '••••' : unknown ? 'Unpriced' : usd(value)}</Text>
                  {!hidden && total > 0 && value != null && value > 0 && (
                    <Text
                      accessibilityLabel={((value / total) * 100).toFixed(1) + '% of known value'}
                      style={[h.note, { color: colors[id] }]}
                    >
                      ● {((value / total) * 100).toFixed(1)}%
                    </Text>
                  )}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={(open ? 'Collapse ' : 'Expand ') + names[id]}
                  onPress={toggleRow}
                  hitSlop={6}
                >
                  <MaterialIcons
                    name={open ? 'keyboard-arrow-up' : 'keyboard-arrow-down'}
                    color={c.dim}
                    size={18}
                    accessible={false}
                  />
                </Pressable>
              </View>
              {props.scroll && props.headingTop && previews.length > 0 && (
                <ProtocolPreview rows={previews} scroll={props.scroll} headingTop={props.headingTop} />
              )}
              {open && slot(id)}
            </View>
          );
        })
      )}
    </Motion.View>
  );
  return {
    header, body, assetTray, cancelReveal,
    spotValues: spot?.values,
    spotLocked: stale.has('spot') || refreshing.has('spot') || !!spot?.mismatch || apps?.spot.status !== 'ok',
    clearPin: pinned && highlight && !hidden ? () => pin(null) : undefined,
  };
}
const styles = StyleSheet.create({
  profileLink: { maxWidth: '100%', minHeight: 44, justifyContent: 'center' },
  mark: {
    width: 37,
    height: 37,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#063343',
  },
  group: { paddingHorizontal: 2, borderRadius: 16 },
  expand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 60, paddingVertical: 6 },
});
