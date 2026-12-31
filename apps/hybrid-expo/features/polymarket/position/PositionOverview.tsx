import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, findNodeHandle, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTopBar, AppTopBarIconButton, AppTopBarTitle } from '@/components/AppTopBar';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { semantic, tokens } from '@/theme';
import { useAccessDraft } from '../AccessDraftSheet';
import { OrderLink } from '../OrderManager';
import { ClaimSheet } from '../ClaimSheet';
import { getPolymarketInspectionHref, type PolymarketInspectionTarget } from '../polymarket.navigation';
import { useDetailBack } from '../useDetailBack';
import { isPolymarketTradeEvent, usePolymarketUserStream } from '../usePolymarketUserStream';
import { decimal, positionStatus } from './exposure';
import { ownedPositionHref, type PositionLink } from './positionLink';
import { readExposure, type PositionSnapshot } from './readExposure';
import { SellReviewSheet } from './SellReviewSheet';

function money(value?: string | number | null) {
  const n = typeof value === 'number' ? value : decimal(value);
  return n == null || !Number.isFinite(n) ? 'Unavailable' : (n < 0 ? '−' : '') + '$' + Math.abs(n).toFixed(2);
}

function Stat({ label, value }: { label: string; value: string }) {
  return <View accessible style={s.stat}><Text style={s.label}>{label}</Text><Text style={s.value}>{value}</Text></View>;
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} style={s.link} onPress={onPress}>
    <Text style={s.action}>{label}</Text>
  </Pressable>;
}

function Pick({ data, fresh, current, sell, inspect }: {
  data: PositionSnapshot; fresh: boolean; current: () => boolean; sell: (target: PolymarketInspectionTarget) => void;
  inspect(restore: () => void): void;
}) {
  const router = useRouter();
  const openDraft = useAccessDraft();
  const trigger = useRef<View>(null);
  const { selected, position, history, previous, historyComplete } = data;
  const viewMarket = () => router.push(getPolymarketInspectionHref(selected.link));
  const state = position?.status === 'Open' ? positionStatus(selected, position.holding, Date.now()) : position?.status;
  const open = fresh && state === 'Open';
  const add = () => {
    if (selected.readOnly || !openDraft || !current() || !open || position?.ask == null || Date.now() - position.at >= 30_000 ||
      positionStatus(selected, position.holding, Date.now()) !== 'Open') return;
    openDraft({
      target: selected.link, label: selected.label, question: selected.line.question || selected.event.title || selected.label,
      side: /^(no|down|lower)$/i.test(selected.label) ? 'no' :
        /^(yes|up|higher)$/i.test(selected.label) ? 'yes' : selected.side,
      price: position.ask, cutoff: selected.cutoff,
      onDismiss: () => requestAnimationFrame(() => {
        const id = findNodeHandle(trigger.current);
        if (id != null) AccessibilityInfo.setAccessibilityFocus(id);
      }),
    });
  };
  const basis = decimal(position?.holding.entryCostUsdc);
  return <>
    <Text style={s.label}>{selected.event.title}</Text>
    <Text accessibilityRole="header" style={s.heading}>{selected.line.question || selected.line.groupItemTitle}</Text>
    <Text style={s.primary}>{selected.label}</Text>
    {!position ? <>
      <Text style={s.value}>{data.partial ? 'Holding could not be verified.' : previous ? 'Position closed' : 'No shares held on this side.'}</Text>
      {previous && <Stat label="Realized P&L on closed position" value={money(previous.realizedPnl)} />}
    </> : <>
      <Text style={s.value}>{fresh ? state : 'Last verified holding'}</Text>
      <Stat label="Shares held" value={String(position.shares)} />
      <Stat label="Free shares" value={fresh && position.inventory ? String(position.inventory.free) : 'Unavailable'} />
      <Stat label="Locked for sale" value={fresh && position.inventory ? String(position.inventory.locked) : 'Unavailable'} />
      <Stat label="Average entry" value={money(position.holding.avgPrice)} />
      <Stat label="Remaining basis before fees" value={money(basis)} />
      <Stat label="Marked value" value={money(position.holding.currentValue)} />
      <Stat label="Unrealized P&L at mark" value={money(position.holding.unrealizedPnl)} />
      <Stat label="Realized P&L reported for this side" value={money(position.holding.realizedPnl)} />
      {open && <>
        <Stat label="Free shares at current bids" value={money(position.exit)} />
        <Text style={s.note}>{!position.inventory ? 'Could not verify open orders. Refresh to check free shares.'
          : !position.inventory.free ? 'All shares are locked.'
          : position.exit == null ? 'No verified bid for the full free balance.'
          : 'Estimated proceeds before sale fees. The mark is not a sell quote.'}</Text>
        <Stat label="Payout if correct" value={money(position.shares)} />
        <Stat label="Remaining basis at risk" value={money(basis)} />
        {!!position.inventory?.free && <Link label="Sell shares" onPress={() => {
          if (current() && positionStatus(selected, position.holding, Date.now()) === 'Open') sell(selected.link);
        }} />}
        {selected.readOnly ? <Text style={s.note}>View only for purchases. Open the market to inspect this pick.</Text>
          : openDraft && position.ask != null ? <Pressable ref={trigger} accessibilityRole="button"
          accessibilityLabel="Add to pick" style={s.link} onPress={add}>
          <Text style={s.action}>Add to pick</Text>
        </Pressable> : <Text style={s.note}>No verified offer to add shares. Refresh to check again.</Text>}
      </>}
      {fresh && !open && <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel="Review settlement"
        style={s.link} onPress={() => { if (current()) inspect(() => {
          const handle = findNodeHandle(trigger.current);
          if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
        }); }}>
        <Text style={s.action}>Review settlement</Text>
      </Pressable>}
    </>}
    <Link label="View market" onPress={viewMarket} />
    {open && position && <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>{position.net && position.net.grouped
        ? 'Event net at settlement' : 'Question net at settlement'}</Text>
      {!position.net ? <Text style={s.note}>Incomplete history or cost basis. Net results are unavailable.</Text> : <>
        <Stat label="Purchase notional" value={money(position.net.costs)} />
        <Stat label="Prior sale notional" value={money(position.net.sales)} />
        <Stat label="Attributed entry fees" value={money(position.net.fees)} />
        {position.net.scenarios.map((row, index) => <Stat key={index} label={row.label} value={money(row.net)} />)}
        <Text style={s.note}>Includes opposing picks and earlier sales in this holding period. Uses reported P&L.
          Entry fees are shown once for reference. Excludes waiting orders and independent questions.</Text>
      </>}
    </View>}
    {!!position?.linked.length && <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>Your other picks in this event</Text>
      {position.linked.map(({ row, label, question }) =>
        <Link key={row.assetId} label={[question || row.title, label, row.currentSize + ' shares'].join('  ')}
          onPress={() => router.push(ownedPositionHref({ conditionId: row.conditionId, asset: row.assetId, proxyWallet: row.wallet }))} />)}
    </View>}
    <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>History for this side</Text>
      {!historyComplete && <Text style={s.note}>History is incomplete. Some trades may be missing.</Text>}
      {historyComplete && !history.length && <Text style={s.note}>No trades found for this side.</Text>}
      {history.map((row, index) => <View style={s.history} key={row.transactionHash + index}>
        <Stat label={(row.side === 'BUY' ? 'Bought ' : 'Sold ') + row.shares + ' shares'} value={money(row.amount)} />
        <Text style={s.label}>{new Date(row.timestamp).toLocaleString()}</Text>
      </View>)}
    </View>
  </>;
}

/** Keyed by account and route in PositionDetailScreen. Keep the sale mounted
 * through inventory refreshes, including the exit of the last share. */
export function PositionOverview({ target }: { target: PositionLink | null }) {
  const { client, tradingAddress, polygonAddress, isLoading } = usePolymarketWallet();
  const back = useDetailBack();
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<PositionSnapshot | null>();
  const [sale, sell] = useState<PolymarketInspectionTarget>();
  const [claim, inspect] = useState<{
    target: PolymarketInspectionTarget; client: NonNullable<typeof client>; wallet: string; signer: string;
    restore: () => void; session: object;
  }>();
  const claimSession = useRef<object | null>(null);
  const wallet = tradingAddress?.toLowerCase();
  const signer = polygonAddress?.toLowerCase();
  const connected = !!client && !!wallet && !!signer && client.account.wallet.toLowerCase() === wallet &&
    client.account.signer?.toLowerCase() === signer;
  useLayoutEffect(() => {
    claimSession.current = connected ? {} : null;
    inspect(undefined);
    return () => { claimSession.current = null; };
  }, [client, connected, wallet, signer, target?.conditionId, target?.heldAsset]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const controller = useRef<AbortController | null>(null);
  const reviewed = useRef<PositionSnapshot | null>(null);
  const focused = useRef(false);
  const load = useCallback(async () => {
    if (!focused.current || !client || !tradingAddress || !target) return;
    reviewed.current = null;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setStatus('loading');
    try {
      const next = await readExposure(client, tradingAddress, target, request.signal);
      if (request.signal.aborted) return;
      reviewed.current = next;
      setData(next);
      setStatus('ready');
    } catch {
      if (!request.signal.aborted) setStatus('failed');
    }
  }, [client, tradingAddress, target]);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; reviewed.current = null; controller.current?.abort(); };
  }, []));
  useFocusedAppStateInterval(load, 30_000, { resetKey: load, runImmediately: true });
  usePolymarketUserStream(client, event => {
    // MATCHED can be delivered without a subsequent trade. Invalidate both
    // inventory and bids before the replacement account reads start.
    if (isPolymarketTradeEvent(event) || (event && typeof event === 'object' && 'type' in event && event.type === 'order')) {
      void load();
    }
  }, () => { if (controller.current && !controller.current.signal.aborted && status !== 'loading') return load(); });
  const allowed = !!target && !!client && !!tradingAddress &&
    client.account.wallet.toLowerCase() === tradingAddress.toLowerCase() &&
    (!target.owner || tradingAddress.toLowerCase() === target.owner.toLowerCase());
  const assetId = data?.selected.link.assetId ?? target?.heldAsset;
  return <View style={[s.screen, { paddingTop: insets.top }]}>
    <AppTopBar left={<AppTopBarIconButton icon="arrow-back" onPress={back} accessibilityLabel="Go back" />}
      center={<AppTopBarTitle>Your pick</AppTopBarTitle>} />
    <ScrollView contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 32 }]}
      refreshControl={<RefreshControl refreshing={allowed && status === 'loading' && !!data} onRefresh={load}
        tintColor={tokens.colors.accent} />}>
      {!allowed ? <Text style={s.value}>{isLoading ? 'Restoring account' : 'Position unavailable for this account.'}</Text> : <>
        {status === 'loading' && !data && <ActivityIndicator accessibilityLabel="Checking position" color={tokens.colors.accent} />}
        {status === 'failed' && <Text accessibilityLiveRegion="polite" style={s.note}>
          {data ? 'Could not refresh. This information may be out of date.' : 'Could not load this position.'}</Text>}
        {status === 'ready' && !data && <Text style={s.value}>Position unavailable</Text>}
        {status !== 'loading' && <Link label={status === 'failed' ? 'Retry loading position' : 'Refresh position'} onPress={load} />}
        {data && <Pick data={data} fresh={status === 'ready'} current={() => focused.current && reviewed.current === data} sell={sell}
          inspect={restore => {
            const session = claimSession.current;
            if (!session || !connected || !client || !wallet || !signer || !focused.current || reviewed.current !== data) return;
            inspect({ target: data.selected.link, client, wallet, signer, restore, session });
          }} />}
      </>}
    </ScrollView>
    {/* The tray is positioned against the screen. Keep its review mounted if
        a private update releases the lock before the cancel reply arrives. */}
    {allowed && assetId && polygonAddress && client.account.signer?.toLowerCase() === polygonAddress.toLowerCase() &&
      <OrderLink key={JSON.stringify([polygonAddress, target.conditionId, assetId])}
        client={client} owner={{ signer: polygonAddress, wallet: tradingAddress }}
        style={{ marginHorizontal: tokens.spacing.lg, marginBottom: insets.bottom }}
        label="View open orders" conditionId={target.conditionId} assetId={assetId}
        hidden={!data?.position || (!!data.position.inventory && !data.position.inventory.locked)} onClose={load} />}
    {allowed && connected && claim && claim.client === client && claim.wallet === wallet && claim.signer === signer &&
      claim.session === claimSession.current && <ClaimSheet origin="profile"
        pick={{ conditionId: claim.target.conditionId, asset: claim.target.assetId, proxyWallet: claim.wallet }}
        close={() => {
          if (claimSession.current !== claim.session) return;
          inspect(undefined);
          requestAnimationFrame(() => {
            if (focused.current && claimSession.current === claim.session &&
                claim.client.account.wallet.toLowerCase() === claim.wallet &&
                claim.client.account.signer?.toLowerCase() === claim.signer) claim.restore();
          });
        }} changed={() => { if (claimSession.current === claim.session) void load(); }} />}
    {allowed && sale && <SellReviewSheet wallet={tradingAddress} target={sale}
      close={() => { sell(undefined); void load(); }} />}
  </View>;
}

const s = StyleSheet.create({
  screen: { backgroundColor: semantic.background.screen, flex: 1 },
  content: { paddingHorizontal: tokens.spacing.lg, gap: 8 },
  primary: { fontSize: 24, fontWeight: '700', color: tokens.colors.accent },
  heading: { fontSize: 18, fontWeight: '700', color: semantic.text.primary },
  stat: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, paddingVertical: 5 },
  label: { fontSize: 14, color: semantic.text.dim, flexShrink: 1 },
  value: { fontSize: 15, fontWeight: '600', color: semantic.text.primary, fontVariant: ['tabular-nums'] },
  note: { fontSize: 14, lineHeight: 21, color: semantic.text.dim },
  link: { minHeight: 48, justifyContent: 'center' },
  action: { color: tokens.colors.accent, fontSize: 16, fontWeight: '600' },
  section: { gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted, paddingTop: 16 },
  history: { paddingBottom: 10 },
});
