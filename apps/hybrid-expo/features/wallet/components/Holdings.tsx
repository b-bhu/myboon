import { assetOwnership } from '../asset-ownership';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import { SOLANA_MARK_SVG } from './ChainMarks';
import { SvgXml } from 'react-native-svg';
import type { Holding, WalletHoldings } from '@myboon/shared/wallet-summary';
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
import { useMeteoraPoolsMeta } from '../app-view/useMeteoraPoolsMeta';
import { PolymarketAppView } from '../app-view/PolymarketAppView';
import SegmentedControl from '@/components/ui/SegmentedControl';
import { AssetHoldings } from './AssetHoldings';
import { Link, h, usd, LiquidityCards, PerpCards } from '../app-view/HoldingCards';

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
  spot: '#AC86FA',
  phoenix: '#F28C60',
  meteora: c.gold,
  pacifica: c.positive,
  polymarket: '#5EA1FF',
};
type Props = {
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
    allocation?: { focus: string | null; toggle: (key: string) => void },
  ) => ReactNode;
  onToken: (item: Holding) => void;
  onFocus?: (id: Id | null) => void;
  holdingsInView?: boolean;
  holdingsLoading?: boolean;
  holdingsError?: string | null;
};
export function useHoldings(props: Props) {
  const {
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
  const [pinned, pin] = useState<string | null>(null);
  const [preview, glide] = useState<string | null>(null);
  const focus = preview ?? pinned;
  const lp = useMeteoraPositions(
    !hidden && (expanded === 'meteora' || lens === 'asset') ? solana : null,
    true,
  );
  const meta = useMeteoraPoolsMeta(lp.positions?.map((position) => position.poolAddress) ?? []);
  const identity = JSON.stringify([solana, evm]);
  useEffect(() => {
    expand(null);
    setLens('protocol');
    pin(null);
    glide(null);
  }, [identity, hidden]);
  useEffect(() => {
    if (props.reset) {
      expand(null);
      setLens('protocol');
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
  const spotCount = holdings?.items.length ?? apps?.spot.summary?.tokenCount ?? 0;
  const rows = WALLET_PROTOCOL_IDS.filter((id) => id !== 'pacifica')
    .map((id) => {
      const app = apps?.[id];
      const unknown =
        id === 'spot' && spotCount > 0 && !app?.valueUsd && !holdings?.items.some((i) => i.valueUsd !== null);
      const value = app?.status === 'ok' && !unknown ? app.valueUsd : null;
      const text =
        id === 'polymarket' && props.resolving
          ? 'Resolving…'
          : props.sources?.[id].status === 'stale'
            ? 'Stale · ' + new Date(props.sources[id].resolvedAt!).toLocaleString()
            : app?.status === 'unavailable'
              ? 'Unavailable'
              : app?.status === 'not_connected'
                ? 'Not connected'
                : id === 'spot'
                  ? spotCount + ' tokens'
                  : lines[id];
      return { id, value, text, unknown };
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const stale =
    !!error || !!holdingsError || !!lp.error || rows.some((r) => props.sources?.[r.id].status === 'stale');
  const model =
    lens === 'asset' && summary
      ? assetOwnership(summary, holdings, lp.positions, meta, lp.hasMore, stale)
      : null;
  const segments = (
    model
      ? [
          ...model.assets.map(({ item }, i) => ({
            id: item.assetKey,
            name: item.symbol ?? item.mint,
            value: Number(item.valueUsd),
            color: ['#A991FF', '#58AAFF', '#55D8EF', '#00D6AD'][i % 4],
          })),
          ...model.residuals.map((r) => ({ id: r.id, name: names[r.id], value: r.usd, color: colors[r.id] })),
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
          accessibilityRole="button"
          accessibilityLabel={holdingsInView ? 'Return to portfolio overview' : 'Show holdings list'}
          accessibilityState={{ expanded: holdingsInView }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          onPress={onToggle}
        >
          <Text
            style={[
              h.label,
              { paddingVertical: 12, fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.2 },
            ]}
          >
            Holdings
          </Text>
          <Text accessible={false} style={h.note}>
            {holdingsInView ? '⌄' : '⌃'}
          </Text>
        </Pressable>
        <SegmentedControl
          label="Holdings view"
          variant="compact"
          selectedKey={lens}
          onValueChange={(value) => {
            if (value === 'protocol' || value === 'asset') {
              setLens(value);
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
          style={{ flexDirection: 'row', height: 40 }}
          onLayout={(e) => {
            width.current = e.nativeEvent.layout.width;
          }}
          onStartShouldSetResponderCapture={(e) => {
            start.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
            return false;
          }}
          onMoveShouldSetResponderCapture={(e) =>
            Math.abs(e.nativeEvent.pageX - start.current.x) >
            Math.max(6, Math.abs(e.nativeEvent.pageY - start.current.y))
          }
          onResponderMove={(e) => {
            let x = ((e.nativeEvent.pageX - start.current.x + origin.current) / width.current) * total;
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
              onPress={() => toggle(id)}
              onPressIn={(e) => {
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
              style={{ flex: value ?? 0, justifyContent: 'center' }}
            >
              <View
                pointerEvents="none"
                style={{
                  marginHorizontal: 1,
                  height: focus === id ? 18 : 11,
                  borderRadius: 4,
                  backgroundColor: color,
                  opacity: focus && focus !== id ? 0.42 : 1,
                }}
              />
            </Pressable>
          ))}
        </View>
      )}
      {highlight && !hidden && (
        <Pressable accessibilityRole="button" onPress={() => pin(null)}>
          <Text style={[h.note, { color: highlight.color }]}>{highlight.name} · share of known value ×</Text>
        </Pressable>
      )}
    </View>
  );
  function slot(id: Id) {
    const locked = stale || apps?.[id]?.status !== 'ok';
    return (
      <View key={identity + id} style={{ gap: 9, paddingHorizontal: 7 }}>
        {lens === 'protocol' &&
          !hidden &&
          id === 'spot' &&
          (holdings && renderTokens ? (
            renderTokens(holdings.items, props.onToken)
          ) : (
            <Text style={h.note}>Token details unavailable</Text>
          ))}
        {lens === 'protocol' && !hidden && id === 'polymarket' && !!evm && (
          <PolymarketAppView compact solana={solana} evm={evm} onOpenMove={onOpenMove} />
        )}
        {lens === 'protocol' && !hidden && id === 'phoenix' && !!solana && (
          <>
            <Text style={h.note}>
              Cash available {usd(apps?.phoenix.summary?.collateralUsd)} · Unrealized P&amp;L{' '}
              {usd(apps?.phoenix.summary?.unrealizedPnlUsd)}
            </Text>
            <PerpCards solana={solana} locked={locked} move={() => onOpenMove({ from: 'phoenix' })} />
          </>
        )}
        {lens === 'protocol' && !hidden && id === 'meteora' && (
          <LiquidityCards
            read={lp}
            meta={meta}
            locked={locked}
            fees={apps?.meteora.summary?.unclaimedFeesUsd ?? null}
          />
        )}
        {lens === 'protocol' && (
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
    <View key={identity}>
      {(loading || holdingsLoading) && <Text style={h.note}>Updating holdings…</Text>}
      {(stale || rows.some((r) => r.text === 'Unavailable')) && !(loading || holdingsLoading) && (
        <Link press={retry}>
          {summary ? 'Incomplete or stale · Retry' : 'Could not load holdings · Retry'}
        </Link>
      )}
      {!summary && !loading && !holdingsLoading && !error && !holdingsError && (
        <Text style={h.note}>Connect a wallet to view holdings</Text>
      )}
      {lens === 'asset' && !!(solana || evm) && !!summary ? (
        <AssetHoldings
          summary={summary}
          model={model}
          focus={focus}
          toggle={toggle}
          holdings={holdings}
          positions={lp.positions}
          meta={meta}
          truncated={lp.hasMore}
          stale={stale}
          loading={holdingsLoading || lp.loading}
          hidden={hidden}
          identity={identity}
          renderTokens={(items, open) => renderTokens?.(items, open, { focus, toggle })}
          onWalletToken={props.onToken}
          onOpenMove={onOpenMove}
          onOpenApp={onSelectApp}
          onRetry={retry}
        />
      ) : lens === 'asset' ? null : (
        summary &&
        rows.map(({ id, value, text, unknown }) => {
          const open = expanded === id;
          return (
            <View
              key={id}
              style={[styles.group, (open || focus === id) && { backgroundColor: c.card, borderRadius: 16 }]}
            >
              <View style={[h.row, { flexWrap: 'nowrap' }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={() => expand(open ? null : id)}
                  style={[styles.expand]}
                >
                  <SvgXml xml={marks[id]} width={34} height={34} />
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
                  style={{ alignItems: 'flex-end', maxWidth: '45%', paddingVertical: 10 }}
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
                  onPress={() => expand(open ? null : id)}
                  hitSlop={6}
                >
                  <Text style={h.label}>{open ? '⌃' : '⌄'}</Text>
                </Pressable>
              </View>
              {open && slot(id)}
            </View>
          );
        })
      )}
    </View>
  );
  return { header, body };
}
const styles = StyleSheet.create({
  group: { paddingHorizontal: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  expand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 66, paddingVertical: 10 },
});
