import { allowsEntry } from '@/lib/app-availability';
import { clearPositionEditor, walletEditorPosition } from '../../wallet/app-view/phoenix-tpsl';
import { useCancelLimit } from './useCancelLimit';
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import {
  AppState,
  BackHandler,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { SvgXml } from 'react-native-svg';
import { PublicKey } from '@solana/web3.js';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHOENIX_MARK_SVG } from '@/features/home/marketBrandAssets';
import { useBalancePrivacy } from '@/features/wallet/wallet-visibility';
import { useWallet } from '@/hooks/useWallet';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import type { MovePrefill } from '@/features/wallet/move-prefill';
import type { Snapshot } from '../trade/review';
import { account, useRead, useMarkets, useHistory, type Source } from './reads';
import { accountLifetime, renewAfter, totals, withdrawal, rows, type Position, type Listing } from './model';
import { Note, Action, Stats, s, tone, usd, usePalette, mask, Palette, useSystemPalette } from './ui';
import { History, Orders } from './Activity';
import { reviewCandidate } from './exits';
import { ExitSheet } from './ExitSheet';
import { CloseSheet } from './CloseSheet';
import { PositionRow } from './Positions';
import { FirstTrade } from './FirstTrade';
import { accountAction } from '../accountAction';
import { AccountSetup } from '../AccountSetup';
import { Move, useBusy } from './Move';

function valid(address: string | null) {
  try {
    return !!address && new PublicKey(address).toBase58() === address;
  } catch {
    return false;
  }
}
export default function Screen() {
  const wallet = useWallet(),
    router = useRouter(),
    connect = useConnectionSheet('solana');
  const params = useLocalSearchParams<{ source?: string; marketId?: string; tab?: string | string[] }>();
  const c = useSystemPalette(),
    insets = useSafeAreaInsets(),
    focused = useIsFocused();
  const back = useCallback(
    () => (router.canGoBack() ? router.back() : router.replace('/markets/phoenix')),
    [router],
  );
  useEffect(() => {
    if (!focused || router.canGoBack()) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [focused, router, back]);
  const owner = wallet.connected && !wallet.isPreparing && valid(wallet.address) ? wallet.address : null;
  return (
    <Palette.Provider value={c}>
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
        <View style={[s.row, { minHeight: 52, paddingRight: 12, gap: 7 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={{ height: 44, width: 44, justifyContent: 'center', alignItems: 'center' }}
            onPress={back}
          >
            <MaterialIcons size={20} name="arrow-back" color={c.text} />
          </Pressable>
          <SvgXml xml={PHOENIX_MARK_SVG} height={20} width={19} />
          <Text accessibilityRole="header" style={[s.bold, { fontSize: 17, color: c.text }]}>
            Phoenix Profile
          </Text>
          {owner && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Manage Solana wallet"
              onPress={() => connect.open('solana')}
              style={{ marginLeft: 'auto', padding: 9, borderRadius: 22, backgroundColor: c.card }}
            >
              <MaterialIcons name="account-balance-wallet" size={20} color={c.gold} />
            </Pressable>
          )}
        </View>
        {owner ? (
          <Profile
            key={JSON.stringify([owner, wallet.sessionKey])}
            owner={owner}
            initialTab={params.tab === 'orders' ? 1 : 0}
            source={{
              symbol: typeof params.source === 'string' ? params.source : undefined,
              marketId: typeof params.marketId === 'string' ? params.marketId : undefined,
            }}
            focused={focused}
            back={back}
          />
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, gap: 16 }}>
            <View style={{ backgroundColor: c.card, padding: 20, borderRadius: 40 }}>
              <SvgXml xml={PHOENIX_MARK_SVG} width={36} height={36} />
            </View>
            <Text style={[s.bold, { color: c.text, fontSize: 21, textAlign: 'center' }]}>
              {wallet.isPreparing ? 'Restoring your wallet…' : 'Your Phoenix account'}
            </Text>
            <Text style={{ color: c.muted, textAlign: 'center', lineHeight: 21 }}>
              {wallet.isPreparing
                ? 'Checking your Solana connection…'
                : 'Connect your Solana wallet to see your balance, positions, open orders and history.'}
            </Text>
            {!wallet.isPreparing && (
              <Pressable
                accessibilityRole="button"
                onPress={() => connect.open('solana')}
                style={{
                  borderWidth: 1,
                  borderColor: c.gold,
                  borderRadius: 14,
                  minHeight: 50,
                  width: '100%',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={[s.bold, { color: c.gold }]}>Connect Solana wallet</Text>
              </Pressable>
            )}
          </View>
        )}
        {connect.visible && (
          <ConnectionSheet
            visible
            chain={connect.chain}
            onConnected={connect.close}
            onClose={connect.close}
          />
        )}
      </View>
    </Palette.Provider>
  );
}
function Equity({ value, small }: { value: string; small: boolean }) {
  const c = usePalette();
  const style = [s.bold, { fontSize: small ? 26 : 31, color: c.text, letterSpacing: -0.6 }];
  // Wrap only at thousands separators. Keep cents and the final group together.
  const groups = value.match(/[^,]+,?/g) ?? [value];
  if (value.length <= 9 || groups.length < 2) return <Text style={style}>{value}</Text>;
  return (
    <View
      accessible
      accessibilityLabel={value}
      style={{ flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%' }}
    >
      {groups.map((part, index) => (
        <Text key={index} numberOfLines={1} adjustsFontSizeToFit style={style}>
          {part}
        </Text>
      ))}
    </View>
  );
}
function Risk({ values, hidden }: { values: ReturnType<typeof totals>; hidden: boolean }) {
  const c = usePalette(),
    { available, margin, utilization, unrealized, leverage, exposure } = values;
  return (
    <View style={{ gap: 8 }}>
      <Stats
        items={[
          ['Available (cross)', hidden ? mask : usd(available)],
          ['Margin used', hidden ? mask : usd(margin)],
          ['Leverage', hidden ? mask : leverage === null ? '—' : leverage.toFixed(2) + '×'],
        ]}
      />
      <View style={s.line}>
        <Note>Margin utilization</Note>
        <Note>{hidden ? mask : utilization === null ? '—' : Number(utilization.toFixed(2)) + '%'}</Note>
      </View>
      <View style={[s.track, { backgroundColor: c.border }]}>
        {!hidden && utilization !== null && (
          <View
            style={{
              height: 5,
              borderRadius: 4,
              width: `${Math.max(0, Math.min(100, utilization))}%`,
              backgroundColor: c.accent,
            }}
          />
        )}
      </View>
      <View style={s.line}>
        <Note>Unrealized P&L</Note>
        <Text style={[s.bold, { color: hidden ? c.muted : tone(c, unrealized) }]}>
          {hidden ? mask : usd(unrealized, true)}
        </Text>
      </View>
      <View style={s.line}>
        <Note>Gross exposure</Note>
        <Text style={[s.bold, { color: hidden ? c.muted : c.text }]}>{hidden ? mask : usd(exposure)}</Text>
      </View>
    </View>
  );
}
const tabs = ['Positions', 'Open orders', 'History'];
function Profile({
  owner,
  initialTab,
  focused,
  source,
  back,
}: {
  owner: string;
  initialTab: 0 | 1;
  focused: boolean;
  source: Source;
  back: () => void;
}) {
  const c = usePalette(),
    router = useRouter(),
    { width } = useWindowDimensions(),
    insets = useSafeAreaInsets(),
    small = width < 360;
  const [hidden, toggle] = useBalancePrivacy();
  const [tab, select] = useState<number>(initialTab);
  const [epoch, set] = useState(0),
    refresh = () => set((n) => n + 1);
  const [now, update] = useState(Date.now);
  const [move, open] = useState<MovePrefill | null>(null),
    lock = useRef(false),
    busy = useBusy(owner);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  const [editing, setEditing] = useState<Position | null>(null);
  const [closing, setClosing] = useState<{ p: Position; listing: Listing } | null>(null);
  const [setup, setSetup] = useState(false);
  const enabled = focused && foreground && !move && !closing && !setup;
  useEffect(() => {
    if (!focused) setSetup(false);
  }, [focused]);
  const [expanded, expand] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    if (!enabled) return;
    update(Date.now());
    const timer = setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);
  const load = useCallback((signal: AbortSignal) => account(owner, signal), [owner]);
  const read = useRead(enabled, epoch, load),
    data = read.value;
  const { applyClose } = read;
  const onVerified = useCallback((snapshot: Snapshot) => applyClose(owner, snapshot), [applyClose, owner]);
  const action = data && accountAction(data);
  const flat =
    data?.status === 'ready' &&
    !!data.accounts?.length &&
    data.accounts.every((child) => !child.positions.length);
  const checkHistory = flat || (tab === 2 && !!data?.accounts);
  const history = useHistory(owner, enabled && checkHistory, epoch, checkHistory, flat);
  const checking = flat && history.loading && !history.rows.length;
  const onboarding =
    action === 'Deposit to trade'
      ? history.noTrades
      : !!action && action !== 'Trade' && action !== 'Trading restricted';
  const markets = useMarkets(data, source, enabled && !onboarding, epoch);
  const active = source.symbol?.replace(/-PERP$/, '');
  const priority =
    active && source.marketId && markets.get(active)?.id === source.marketId ? active : undefined;
  const { positions, orders } = useMemo(
    () => rows(data?.accounts ?? [], markets, priority),
    [data, markets, priority],
  );
  useEffect(() => {
    if (expanded && !positions.some((p) => p.key === expanded)) {
      expand(null);
    }
  }, [expanded, positions]);
  const expired = read.at !== undefined && (Date.now() - read.at >= accountLifetime || Date.now() < read.at);
  const { retry, renew } = read;
  const closeMove = useCallback(() => {
    lock.current = false;
    open(null);
  }, []);
  const stickyHeight = useRef(49);
  // Renew before expiry so a normal background read never blanks a valid snapshot.
  const due = read.at !== undefined && (now - read.at >= renewAfter || expired);
  const previousEnabled = useRef(enabled);
  useEffect(() => {
    // Enabling useRead already starts a request in its layout effect.
    const resumed = enabled && !previousEnabled.current;
    previousEnabled.current = enabled;
    if (enabled && !resumed && due && !read.loading && !read.failed) renew();
  }, [enabled, due, read.loading, read.failed, renew]);
  const stale = !!(expired || read.failed || (read.loading && !read.background) || !enabled);
  const cancellation = useCancelLimit(
    owner,
    refresh,
    focused && !hidden && !move && !closing && !setup,
    markets,
    epoch,
  );
  const blocked =
    !!cancellation.running || stale || busy || data?.status !== 'ready' || data.pending !== null;
  const candidate = editing && !blocked ? reviewCandidate(editing, positions) : undefined;
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  useEffect(() => {
    if (typeof edit !== 'string' || !edit || !focused || !data || read.loading) return;
    const target =
      !blocked && !hidden && !editing && tab === 0 && !expanded
        ? walletEditorPosition(owner, edit, positions)
        : undefined;
    if (target === 'loading') return;
    clearPositionEditor(edit);
    if (target) {
      expand(target.key);
      setEditing(target);
    }
  }, [edit, focused, data, read.loading, blocked, hidden, editing, tab, expanded, owner, positions]);
  const reason = !blocked && data ? withdrawal(data) : null;
  const count = [positions.length, orders.some((o) => o.state === 'unknown') ? '?' : orders.length];
  const values = data && totals(data);
  const funded = flat && history.noTrades && (values?.equity ?? 0) > 0 && values?.available != null;
  const showRisk = !funded && !checking;
  const available = values?.available;
  const balanceUsd = funded ? available : values?.equity;
  const balance =
    balanceUsd != null && balanceUsd >= 0
      ? balanceUsd > 0 && balanceUsd < 0.01
        ? '<$0.01'
        : '$' + balanceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : usd(balanceUsd ?? null);
  const idle =
    flat &&
    !orders.length &&
    values?.margin === 0 &&
    values.exposure === 0 &&
    values.available === values.equity &&
    values.unrealized === 0;
  const depositReceived = funded && history.rows[0]?.type === 'deposit';
  function view(m: Listing) {
    if (!m.route) return;
    if (m.route === source.symbol && m.id === source.marketId && router.canGoBack()) back();
    else router.push({ pathname: '/markets/phoenix/[symbol]', params: { symbol: m.route, marketId: m.id } });
  }
  function reveal(box: View) {
    const parent = viewport.current;
    if (!parent) return;
    box.measureLayout(
      parent,
      (_x, y, _w, h) =>
        parent.measure((_a, _b, _c, height) => {
          const delta = Math.min(y - stickyHeight.current - 7, y + h + insets.bottom + 16 - height);
          if (delta > 0) scroll.current?.scrollTo({ y: offset.current + delta });
        }),
      () => {},
    );
  }
  const offset = useRef(0);
  const viewport = useRef<View>(null);
  const rowOffsets = useRef(new Map<string, number>());
  const overviewHeight = useRef(0);
  const anchor = useRef<{ id: string; offset: number } | null>(null);
  // Row and overview layout settle independently, including late chart results.
  // Keep compensating until the user takes control of scrolling.
  const restore = useCallback(() => {
    const saved = anchor.current;
    if (!saved || !enabled || history.loading || read.loading) return;
    const top = rowOffsets.current.get(saved.id);
    if (top != null)
      scroll.current?.scrollTo({
        y: overviewHeight.current + stickyHeight.current + top - saved.offset,
        animated: false,
      });
  }, [enabled, history.loading, read.loading]);
  useLayoutEffect(() => {
    if (tab !== 2 || hidden) {
      anchor.current = null;
      return;
    }
    if (!enabled) {
      if (anchor.current) return;
      const relative = offset.current - overviewHeight.current - stickyHeight.current;
      if (relative < 0) return;
      const row = history.rows.find((r) => (rowOffsets.current.get(r.id) ?? -1) >= relative);
      if (row) anchor.current = { id: row.id, offset: rowOffsets.current.get(row.id)! - relative };
      return;
    }
    if (anchor.current && !history.loading && !history.rows.some((r) => r.id === anchor.current?.id))
      anchor.current = null;
    const timer = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(timer);
  }, [enabled, hidden, tab, history.rows, history.loading, restore]);
  const clearAnchor = () => {
    anchor.current = null;
  };

  if (!data || onboarding) {
    const deposit = action === 'Deposit to trade';
    const pending = action === 'Check registration status';
    const activation = data?.status === 'activation_required';
    const disabled = (!!read.loading && (!read.background || expired)) || busy || !!move || setup;
    return (
      <>
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: 'center',
            alignItems: 'center',
            padding: 26,
            paddingBottom: insets.bottom + 42,
            gap: 14,
          }}
          refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} tintColor={c.text} />}
        >
          <View
            style={{
              width: 128,
              height: 128,
              borderRadius: 64,
              borderWidth: 1,
              borderColor: c.border,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 10,
            }}
          >
            <View
              style={{
                width: 94,
                height: 94,
                borderRadius: 48,
                backgroundColor: c.card,
                borderWidth: 1,
                borderColor: c.border,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <SvgXml xml={PHOENIX_MARK_SVG} width={49} height={49} />
            </View>
            <View
              style={{
                position: 'absolute',
                right: 15,
                top: 14,
                width: 9,
                height: 9,
                borderRadius: 5,
                backgroundColor: c.gold,
              }}
            />
            <View
              style={{
                position: 'absolute',
                bottom: 19,
                left: 12,
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: c.gain,
              }}
            />
          </View>
          <Text
            accessibilityRole="header"
            style={[s.bold, { fontSize: 23, color: c.text, textAlign: 'center' }]}
          >
            {read.failed
              ? 'Could not check your account'
              : !data
                ? 'Checking account…'
                : pending
                  ? 'Registration pending'
                  : !allowsEntry('phoenix') ? 'Phoenix � View only' : deposit
                    ? 'Your account is ready'
                    : activation
                      ? 'Activate your Phoenix account'
                      : 'No Phoenix account yet'}
          </Text>
          {!!data && !read.failed && (
            <Text
              style={{ fontSize: 15, color: c.muted, textAlign: 'center', lineHeight: 22, maxWidth: 310 }}
            >
              {pending
                ? 'Check your account status before trying again.'
                : !allowsEntry('phoenix') ? 'New accounts and deposits are unavailable in this build.' : deposit
                  ? 'Deposit USDC from your Solana wallet to place your first trade.'
                  : activation
                    ? 'Activate your account to start trading perpetuals.'
                    : 'Open a Phoenix account to start trading perpetuals.'}
            </Text>
          )}
          {((!!data && (pending || allowsEntry('phoenix'))) || read.failed) && (
            <Pressable
              accessibilityRole="button"
              disabled={disabled}
              style={{
                width: '100%',
                maxWidth: 380,
                borderColor: c.gold,
                borderWidth: 1,
                borderRadius: 13,
                minHeight: 52,
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: 12,
                opacity: disabled ? 0.6 : 1,
              }}
              onPress={() => {
                if (disabled) return;
                if (
                  read.failed ||
                  pending ||
                  !read.at ||
                  Date.now() - read.at >= accountLifetime ||
                  Date.now() < read.at
                )
                  return retry();
                if (!allowsEntry('phoenix')) return;
                if (deposit) open({ to: 'phoenix' });
                else setSetup(true);
              }}
            >
              <Text style={[s.bold, { color: c.gold, fontSize: 16 }]}>
                {read.failed ? 'Retry account check' : action}
              </Text>
            </Pressable>
          )}
        </ScrollView>
        {focused && setup && data && allowsEntry('phoenix') && <AccountSetup data={data} onClose={() => setSetup(false)} />}
        {move && (
          <Move
            owner={owner}
            prefill={move}
            withdrawable={0}
            close={closeMove}
            active={focused && foreground}
            expires={(read.at ?? 0) + accountLifetime}
          />
        )}
      </>
    );
  }
  return (
    <View style={{ flex: 1 }} ref={viewport} collapsable={false}>
      <ScrollView
        ref={scroll}
        onScrollBeginDrag={clearAnchor}
        onTouchStart={clearAnchor}
        contentContainerStyle={{ flexGrow: 1 }}
        stickyHeaderIndices={[1]}
        accessibilityActions={[{ name: 'refresh', label: 'Refresh profile' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'refresh') refresh();
        }}
        accessibilityElementsHidden={!!move}
        importantForAccessibility={move ? 'no-hide-descendants' : 'auto'}
        onScroll={(e) => {
          offset.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} tintColor={c.text} />}
      >
        <View
          onLayout={(e) => {
            overviewHeight.current = e.nativeEvent.layout.height;
            restore();
          }}
          style={{ paddingHorizontal: small ? 12 : 18, paddingTop: 4, paddingBottom: 12, gap: 8 }}
        >
          <View style={s.line}>
            <View style={{ maxWidth: '100%' }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
                hitSlop={6}
                onPress={toggle}
                style={[s.row, { minHeight: 36 }]}
              >
                <Note>{funded ? 'Available to trade' : 'Account equity'}</Note>
                <MaterialIcons name={hidden ? 'visibility-off' : 'visibility'} color={c.muted} size={17} />
              </Pressable>
              <Equity value={hidden ? mask : balance} small={small} />
            </View>
            <View style={[s.row, { gap: small ? 6 : 12 }]}>
              {['Deposit', 'Withdraw'].map((label, i) => {
                if (!i && !allowsEntry('phoenix')) return null;
                const disabled = hidden || blocked || !!(i && reason);
                return (
                  <Pressable
                    key={label}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={() => {
                      if (disabled || lock.current) return;
                      if (!read.at || Date.now() - read.at >= accountLifetime || Date.now() < read.at) {
                        retry();
                        return;
                      }
                      lock.current = true;
                      open(i ? { from: 'phoenix' } : { to: 'phoenix' });
                    }}
                    style={{
                      alignItems: 'center',
                      minWidth: 44,
                      paddingVertical: 6,
                      gap: 5,
                      opacity: disabled ? 0.55 : 1,
                    }}
                  >
                    <View
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: 19,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: i ? c.card : c.gold,
                      }}
                    >
                      <MaterialIcons
                        name={i ? 'arrow-upward' : 'arrow-downward'}
                        size={21}
                        color={i ? c.accent : '#031F2C'}
                      />
                    </View>
                    <Text style={{ color: c.text, fontWeight: '600', fontSize: 11 }}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {depositReceived && !hidden && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Deposit received"
              accessibilityHint="View deposit history"
              onPress={() => {
                select(2);
                expand(null);
              }}
              style={[s.row, { minHeight: 36, alignSelf: 'flex-start', gap: 5 }]}
            >
              <MaterialIcons name="check-circle-outline" size={16} color={c.gain} />
              <Text style={{ color: c.gain, fontSize: 13, fontWeight: '500' }}>Deposit received</Text>
              <MaterialIcons name="chevron-right" size={16} color={c.gain} />
            </Pressable>
          )}
          {hidden && <Note>Show balances to use Move</Note>}
          {read.failed && (
            <Action
              label={
                data && !hidden
                  ? 'Updated ' + Math.max(0, Math.floor((now - read.at!) / 1000)) + 's ago. Retry'
                  : 'Account unavailable. Retry'
              }
              onPress={read.retry}
            />
          )}
          {!hidden && data && !stale && (
            <>
              {data.status === 'restricted' && (
                <>
                  <Note>This account is read-only</Note>
                  <Action
                    label="Open Phoenix in Wallet"
                    onPress={() => router.navigate({ pathname: '/', params: { openApp: 'phoenix' } })}
                  />
                </>
              )}
              {!!data.pending && <Note>Refresh to check your pending request</Note>}
              {data.status === 'ready' && data.equityUsd === 0 && <Note>Zero equity</Note>}
              {busy && <Note>Wallet busy</Note>}
              {!!reason && <Note>{reason}</Note>}
            </>
          )}
          {showRisk && !idle && values && data?.accounts && <Risk {...{ values, hidden }} />}
        </View>
        <View
          onLayout={(e) => {
            stickyHeight.current = e.nativeEvent.layout.height;
            restore();
          }}
          style={{ backgroundColor: c.bg }}
        >
          <View
            style={[
              s.row,
              {
                flexWrap: 'wrap',
                rowGap: 0,
                justifyContent: 'space-between',
                backgroundColor: c.card,
                borderTopLeftRadius: 22,
                borderTopRightRadius: 22,
                paddingHorizontal: small ? 12 : 16,
              },
            ]}
          >
            {tabs.map((label, i) => (
              <Pressable
                key={label}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === i }}
                onPress={() => {
                  select(i);
                  expand(null);
                }}
                style={[
                  s.row,
                  {
                    maxWidth: '100%',
                    minHeight: 49,
                    gap: 5,
                    borderBottomWidth: 2,
                    borderColor: tab === i ? c.accent : 'transparent',
                  },
                ]}
              >
                <Text
                  style={{
                    color: tab === i ? c.text : c.muted,
                    fontSize: small ? 12 : 13,
                    fontWeight: '700',
                    flexShrink: 1,
                  }}
                >
                  {label}
                </Text>
                {!hidden && data?.accounts && i < 2 && count[i] !== 0 && (
                  <Text
                    style={{
                      color: c.text,
                      backgroundColor: c.border,
                      fontSize: 11,
                      paddingHorizontal: 4,
                      paddingVertical: 2,
                      borderRadius: 10,
                    }}
                  >
                    {count[i]}
                  </Text>
                )}
              </Pressable>
            ))}
          </View>
        </View>
        <View
          style={{
            paddingHorizontal: small ? 12 : 16,
            backgroundColor: c.card,
            flexGrow: 1,
            paddingBottom: 28 + insets.bottom,
            paddingTop: 5,
          }}
        >
          {hidden ? (
            <Note>{mask}</Note>
          ) : tab === 2 ? (
            <History
              {...{ history, markets }}
              compact={funded}
              record={(id, y) => {
                rowOffsets.current.set(id, y);
                if (anchor.current?.id === id) restore();
              }}
            />
          ) : !data?.accounts ? (
            <Note>{read.loading ? 'Loading…' : 'Account data unavailable'}</Note>
          ) : (
            <>
              {tab === 0 && !!cancellation.recoveryMessage && <Note>{cancellation.recoveryMessage}</Note>}
              {stale && enabled && !read.loading && <Note>Refresh to see your current balance</Note>}
              {funded && (tab === 0 || !orders.length) ? (
                <FirstTrade
                  orders={tab === 1}
                  hasOrders={orders.length > 0}
                  explore={() => router.dismissTo('/markets/phoenix')}
                />
              ) : tab === 1 ? (
                <Orders {...{ orders, markets, cancellation, blocked }} />
              ) : positions.length ? (
                positions.map((p) => (
                  <PositionRow
                    key={p.key}
                    {...{ p, markets, now, stale, view, reveal }}
                    expanded={p.key === expanded}
                    edit={() => setEditing(p)}
                    blocked={blocked}
                    close={(listing) => setClosing({ p, listing })}
                    toggle={() => {
                      expand(expanded === p.key ? null : p.key);
                    }}
                  />
                ))
              ) : (
                <Note>No open positions</Note>
              )}
            </>
          )}
        </View>
      </ScrollView>
      {editing && focused && !hidden && (
        <ExitSheet
          p={editing}
          reviewPosition={
            candidate
              ? () => {
                  setEditing(candidate);
                  expand(candidate.key);
                }
              : undefined
          }
          current={positions.find((pos) => pos.key === editing.key)}
          {...{ owner, markets, now, blocked }}
          dismiss={(submitted) => {
            setEditing(null);
            if (submitted) retry();
          }}
        />
      )}
      {closing && focused && !hidden && (
        <CloseSheet {...closing} onVerified={onVerified} dismiss={() => setClosing(null)} />
      )}
      {move && (
        <Move
          owner={owner}
          prefill={move}
          withdrawable={
            data && !withdrawal(data)
              ? (data.accounts?.find((c) => !c.subaccountIndex)?.withdrawableUsdc ?? 0)
              : 0
          }
          close={closeMove}
          active={focused && foreground}
          expires={(read.at ?? 0) + accountLifetime}
        />
      )}
    </View>
  );
}
