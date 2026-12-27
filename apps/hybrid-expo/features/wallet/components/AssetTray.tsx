import { useLayoutEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { Holding, WalletHoldings } from '@myboon/shared/wallet-summary';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { Link, h, usd } from '../app-view/HoldingCards';
import { WalletPosition } from '../app-view/WalletPosition';
import { positionFacts, rangeLabel, shortPosition } from '../app-view/meteora-positions-view';
import { type Asset, units } from '../asset-ownership';
import {
  assetIdentity,
  polymarketCash,
  sourceGroups,
  sourceState,
  venueLabels,
  type SourceContext,
  type Venue,
} from '../asset-sources';
import type { MovePrefill } from '../move-prefill';
import { tokenInstrument } from '../token-history';
import type { WalletActionMode } from '../wallet-mode';
import { WalletModeSwitch } from './WalletModeSwitch';
import { tokenName } from './HeldTokens';

export type AssetActions = {
  selection: AssetSelection | null;
  select: (selection: AssetSelection | null) => boolean | void;
  active: boolean;
  owner: string;
  solanaConnected: boolean;
  swap: (mint: string) => void;
  move: (item: Holding) => void;
  openLiquidity: (push: () => void) => void;
  transfer: (mode: 'send' | 'receive') => void;
};
type Props = SourceContext & {
  actions: AssetActions;
  assets: Asset[];
  holdings: WalletHoldings | null;
  colors: Record<Venue, string>;
  hidden: boolean;
  identity: string;
  openMove: (prefill: MovePrefill) => void;
  retry: () => void;
};
export type AssetSelection = {
  scope: string;
  key: string;
  venue: Venue | null;
  previous?: Venue | null;
  removed?: Venue;
  liquidity: boolean;
  chooser: boolean;
  direct: boolean;
};

export function useAssetTray(props: Props) {
  const { actions, assets, hidden, retry, holdings } = props;
  const router = useRouter();
  const { selection, select } = actions;
  const scope = JSON.stringify([actions.owner, props.identity]);
  const resolve = (key: string) => assets.find((a) => assetIdentity(a.item) === key);
  const asset = actions.active && selection?.scope === scope ? resolve(selection.key) : null;
  const groups = asset ? sourceGroups(asset) : [];
  const group = groups.find((g) => g.id === selection?.venue);
  // Only the committed view can dispatch. Invalidate it synchronously on selection
  // or handoff, even if two presses arrive in the same frame.
  const current = useRef<object | null>(null);
  const frame = {};
  useLayoutEffect(() => {
    current.current = frame;
    if (selection && !asset) select(null);
    else if (selection?.venue && !group) {
      select({
        ...selection,
        removed: selection.venue,
        venue: null,
        chooser: true,
        liquidity: false,
        direct: false,
      });
    } else if (selection?.previous && !groups.some((g) => g.id === selection.previous)) {
      select({ ...selection, previous: null, removed: selection.previous });
    }
    return () => {
      current.current = null;
    };
  });
  function claim() {
    if (current.current !== frame) return false;
    current.current = null;
    return true;
  }
  function change(next: AssetSelection | null) {
    return claim() && select(next) !== false;
  }
  const open = (item: Holding) => {
    if (!actions.active || selection) return;
    const key = assetIdentity(item);
    const candidate = resolve(key);
    if (!candidate) return;
    const sources = sourceGroups(candidate);
    const preferred = sources.find((g) => g.id !== 'meteora') ?? sources[0];
    if (!preferred) return;
    const chooser = sources.length > 1;
    change({
      scope,
      key,
      venue: preferred.id,
      chooser,
      liquidity: !chooser && preferred.id === 'meteora',
      direct: !chooser && preferred.id === 'spot' && sourceState(candidate, preferred, props).enabled,
    });
  };
  if (!asset || !selection) return { open, tray: null };

  const { item, wallet } = asset;
  const symbol = tokenName(item);
  const state = group && sourceState(asset, group, props);
  const dismiss = () => change(null);
  const choose = (venue: Venue) =>
    change({
      ...selection,
      venue,
      previous: venue === 'meteora' ? selection.venue : null,
      direct: false,
      liquidity: venue === 'meteora',
      chooser: true,
    });
  const back =
    selection.liquidity && selection.chooser
      ? () => change({ ...selection, venue: selection.previous ?? null, previous: null, liquidity: false })
      : undefined;
  const submit = (mode: WalletActionMode) => {
    // The destination replaces the asset in one transition. Dismissing first
    // would retire this handoff before its exact source reaches the panel.
    if (!state?.enabled || !state.actions.includes(mode) || !claim()) return;
    if (group?.id === 'phoenix' || group?.id === 'polymarket') props.openMove({ from: group.id });
    else if (wallet && group?.id === 'spot') {
      if (mode === 'move') actions.move(wallet);
      else if (mode === 'swap') actions.swap(wallet.mint);
      else actions.transfer(mode);
    }
  };
  const walletAction = (mode: WalletActionMode) =>
    state?.actions.includes(mode) ? () => submit(mode) : undefined;
  const manage = (poolAddress: string, positionAddress: string) => {
    if (
      !selection.liquidity ||
      !state?.enabled ||
      group?.id !== 'meteora' ||
      !poolAddress ||
      !positionAddress ||
      !group.legs.some(
        (leg) =>
          leg.position?.poolAddress === poolAddress &&
          leg.position.address === positionAddress &&
          BigInt(leg.quantityRaw) > 0n,
      ) ||
      !change(null)
    )
      return;
    actions.openLiquidity(() => router.push({
      pathname: '/markets/meteora/positions',
      params: { poolAddress, positionAddress, action: 'manage' },
    }));
  };

  const liquidity = selection.liquidity && group?.id === 'meteora';
  const direct = selection.direct && groups.length === 1 && group?.id === 'spot';
  const native = item.kind === 'native';
  const chart =
    !direct && !polymarketCash(item) && tokenInstrument(item.mint, native)
      ? { address: item.mint, native, symbol }
      : null;
  const sourcesVisible = selection.chooser || groups.length > 1 || !group;
  const amount = (raw: string) => (hidden ? '••••' : units(raw, item.decimals));
  const value = (mark: number | null) => (hidden ? '••••' : mark === null ? 'Unpriced' : usd(mark));
  const status = !group
    ? (selection.removed ? venueLabels[selection.removed] : 'Source') +
      ' no longer available · Select a source'
    : state?.problem
      ? venueLabels[group.id] + ' · ' + state.problem
      : group.id === 'spot'
        ? amount(group.quantityRaw) + ' ' + symbol + ' held in Wallet'
        : group.id === 'meteora'
          ? 'Held in Meteora liquidity'
          : venueLabels[group.id] +
            ' · Available to move ' +
            (hidden ? '••••' : group.availableRaw === null ? '—' : amount(group.availableRaw) + ' ' + symbol);
  const affected = group?.id ?? selection.removed;
  const recovery =
    affected && !props.refreshing.has(affected) && (state?.problem || props.stale.has(affected)) ? (
      <Link press={retry}>Retry sources</Link>
    ) : null;
  const body =
    direct && wallet && holdings ? (
      <>
        {state?.problem && <Text style={h.note}>{status}</Text>}
        <WalletPosition
          solana={props.solana}
          mint={wallet.mint}
          assetKey={wallet.assetKey}
          holdings={{ ...holdings, items: [wallet] }}
          displayValues={new Map([[wallet, item.valueUsd]])}
          hidden={hidden}
          busy={!state?.enabled}
          onSwap={walletAction('swap')}
          onMove={walletAction('move')}
          onSend={walletAction('send')}
          onReceive={walletAction('receive')}
        />
        {recovery}
      </>
    ) : (
      <View style={{ gap: 10, paddingVertical: 10 }}>
        {back && <Link press={back}>‹ Back</Link>}
        <View style={[h.card, styles.card]}>
          <View style={h.row}>
            <Text style={h.note}>{liquidity ? symbol + ' in liquidity' : 'Your balance'}</Text>
            <Text style={h.label}>
              {amount(liquidity ? group.quantityRaw : item.quantityRaw)} {symbol}
            </Text>
          </View>
          <Text style={[h.label, styles.total]}>
            {value(liquidity ? group.usd : item.valueUsd === null ? null : Number(item.valueUsd))}
          </Text>
          {(liquidity ? group.partial : asset.partial) && <Text style={h.note}>Partial coverage</Text>}
          {!liquidity && sourcesVisible && (
            <>
              {!hidden && groups.length > 1 && (
                <View
                  accessibilityRole="summary"
                  accessibilityLabel={groups.length + ' asset sources'}
                  style={styles.bar}
                >
                  {groups.map((g) => (
                    <View
                      key={g.id}
                      style={{ flex: g.share, borderRadius: 4, backgroundColor: props.colors[g.id] }}
                    />
                  ))}
                </View>
              )}
              {groups.map((g) => {
                const selected = group?.id === g.id;
                return (
                  <Pressable
                    key={g.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => choose(g.id)}
                    style={[h.row, styles.row, selected && styles.selected]}
                  >
                    <View style={[styles.dot, { backgroundColor: props.colors[g.id] }]} />
                    <Text style={h.label}>{venueLabels[g.id]}</Text>
                    <Text style={[h.note, { marginLeft: 'auto' }]}>
                      {amount(g.quantityRaw)} {symbol}
                    </Text>
                    <Text style={h.label}>{value(g.usd)}</Text>
                    <Text accessible={false} style={[h.label, { color: selected ? c.gold : c.dim }]}>
                      {selected ? '⌄' : '›'}
                    </Text>
                  </Pressable>
                );
              })}
            </>
          )}
          <Text accessibilityLiveRegion="polite" style={[h.note, { textAlign: 'center', paddingTop: 7 }]}>
            {status}
          </Text>
        </View>
        {liquidity && (
          <View style={[h.grid, { gap: 8 }]}>
            {group.legs.map(
              ({ position, quantityRaw, usd }) =>
                position && (
                  <Pressable
                    key={position.address}
                    accessibilityRole="button"
                    disabled={!state?.enabled}
                    accessibilityHint="Manage position"
                    accessibilityState={{ disabled: !state?.enabled }}
                    onPress={() => manage(position.poolAddress, position.address)}
                    style={[h.card, styles.position]}
                  >
                    <Text style={h.label}>{position.poolName} ↗</Text>
                    <Text style={h.note}>{hidden ? '••••' : shortPosition(position.address)}</Text>
                    <Text style={h.label}>
                      {amount(quantityRaw)} {symbol}
                    </Text>
                    <Text style={h.label}>{value(usd)}</Text>
                    <Text style={h.note}>
                      {hidden ? '••••' : rangeLabel(position.minPrice, position.maxPrice)}
                    </Text>
                    <Text style={h.note}>{hidden ? '••••' : positionFacts(position).status}</Text>
                  </Pressable>
                ),
            )}
          </View>
        )}
        {recovery}
      </View>
    );
  const footer =
    !direct && state?.actions.length ? (
      <WalletModeSwitch mode={null} actions={state.actions} locked={!state.enabled} onSelect={submit} />
    ) : null;
  return {
    open,
    tray: { title: liquidity ? 'Meteora' : symbol, chart, direct, body, footer, dismiss, back },
  };
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 0, marginHorizontal: 1, borderRadius: 17, backgroundColor: c.navy },
  total: { marginTop: 3, fontSize: 27, fontWeight: '700' },
  bar: {
    flexDirection: 'row',
    gap: 3,
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: 12,
    marginBottom: 7,
  },
  row: { minHeight: 43, paddingHorizontal: 8, borderRadius: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  selected: { backgroundColor: '#FFFFFF12' },
  position: { flexBasis: 145, flexGrow: 1, flexShrink: 1 },
});
