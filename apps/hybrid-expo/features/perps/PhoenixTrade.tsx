import { allowsEntry } from '@/lib/app-availability';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  BackHandler,
  Platform,
  findNodeHandle,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { useWallet } from '@/hooks/useWallet';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import { METEORA_COLORS as c } from '../meteora/meteora.theme';
import { fetchPhoenixMarket, type PhoenixMarket } from './phoenix.api';
import type { ChartContext } from './PhoenixPriceChart';
import { accountAction } from './accountAction';
import { account, useRead } from './profile/reads';
import { Move, useBusy } from './profile/Move';
import { AccountSetup } from './AccountSetup';
import { Ticket } from './trade/Ticket';
import { client, tradeConnection } from './trade/client';
import type { Sign } from './trade/execution';
import { Session } from './trade/session';

type Props = {
  market: PhoenixMarket;
  trading: boolean;
  setTrading: (v: boolean) => void;
  back: React.RefObject<() => void>;
  context: React.RefObject<ChartContext | null>;
  fx: boolean;
  onMarket: (m: PhoenixMarket) => void;
};
export function PhoenixTrade({ market, trading, setTrading, back, context, fx, onMarket }: Props) {
  const wallet = useWallet();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const connect = useConnectionSheet('solana');
  const [owner, setOwner] = useState<string | null>(null);
  const [panel, setPanel] = useState<'setup' | 'deposit' | null>(null);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  const busy = useBusy(wallet.address ?? '');
  const attempt = useRef(0);
  const [token, setToken] = useState(0);
  const button = useRef<View>(null);
  const [notice, setNotice] = useState('');
  const session = JSON.stringify([wallet.sessionKey, wallet.address, market.venueSymbol]);
  // V2 signs the reviewed versioned transaction and submits it through RPC.
  const discoveryOnly = !allowsEntry('phoenix');
  const canTrade = !discoveryOnly &&
    focused &&
    wallet.connected &&
    !!wallet.address &&
    !wallet.isPreparing &&
    typeof wallet.signTransaction === 'function';
  const address = wallet.address;
  const load = useCallback((signal: AbortSignal) => account(address!, signal), [address, wallet.sessionKey]);
  const enabled = canTrade && active && !owner && !panel;
  const read = useRead(enabled, 0, load);
  const data = read.value?.authority === address ? read.value : undefined;
  const { retry, at, failed, loading } = read;
  useEffect(() => {
    if (!enabled || !at || failed || loading) return;
    const timer = setTimeout(retry, Math.max(0, at + (data?.pending ? 5000 : 30000) - Date.now()));
    return () => clearTimeout(timer);
  }, [enabled, at, failed, loading, retry, data]);
  const action = discoveryOnly ? 'View only' : wallet.isPreparing
    ? 'Restoring wallet…'
    : !canTrade
      ? 'Connect wallet'
      : failed
        ? 'Retry account check'
        : loading || !data
          ? 'Checking account…'
          : accountAction(data);
  const disabled = discoveryOnly ||
    !active ||
    !market.tradeable ||
    wallet.isPreparing ||
    action === 'Checking account…' ||
    action === 'Trading restricted' ||
    (busy && canTrade);
  const visible = canTrade && owner === session && market.tradeable;
  const dismissPanel = useCallback(() => setPanel(null), []);
  useLayoutEffect(() => {
    if (!canTrade) dismissPanel();
  }, [canTrade, dismissPanel]);
  useLayoutEffect(() => {
    dismissPanel();
  }, [session, dismissPanel]);
  const close = useCallback(() => {
    setOwner(null);
    setTrading(false);
    requestAnimationFrame(() => {
      button.current?.focus();
      const tag = Platform.OS === 'web' ? null : findNodeHandle(button.current);
      if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
    });
  }, [setTrading]);
  useLayoutEffect(() => {
    if (owner && !visible) close();
    else if (trading !== visible) setTrading(visible);
  }, [visible, owner, close, setTrading, trading]);
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back.current();
      return true;
    });
    return () => sub.remove();
  }, [visible, back]);
  useEffect(() => {
    if (!visible) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const next = await fetchPhoenixMarket(market.venueSymbol, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (
          next.metadata.marketPubkey !== market.metadata.marketPubkey ||
          !next.tradeable ||
          next.maxLeverage !== market.maxLeverage ||
          next.metadata.isolatedOnly !== market.metadata.isolatedOnly ||
          next.precision.baseLotsDecimals !== market.precision.baseLotsDecimals ||
          next.tickSize !== market.tickSize
        ) {
          setNotice('Market changed. Reopen the market to refresh.');
          close();
          if (next.metadata.marketPubkey === market.metadata.marketPubkey) onMarket(next);
          return;
        }
        timer = setTimeout(sync, 10000);
      } catch {
        if (!ctrl.signal.aborted) {
          setNotice('Market status unavailable. Refresh before trading.');
          close();
        }
      }
    }
    void sync();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [
    visible,
    market.venueSymbol,
    market.metadata.marketPubkey,
    market.metadata.isolatedOnly,
    market.maxLeverage,
    market.precision.baseLotsDecimals,
    market.tickSize,
    close,
    onMarket,
  ]);
  if (visible) return <Connected key={session} {...{ wallet, market, context, fx, close, back }} />;
  return (
    <>
      <View
        style={{
          backgroundColor: c.surface,
          paddingHorizontal: 14,
          paddingTop: 10,
          paddingBottom: Math.max(10, insets.bottom),
          borderTopWidth: 1,
          borderColor: c.border,
        }}
      >
        {!!notice && (
          <Text accessibilityRole="alert" style={{ color: c.text }}>
            {notice}
          </Text>
        )}
        <Pressable
          ref={button}
          accessibilityRole="button"
          disabled={disabled}
          accessibilityState={{ disabled }}
          onPress={() => {
            if (disabled) return;
            setNotice('');
            if (canTrade) {
              if (
                !data ||
                failed ||
                !at ||
                Date.now() - at >= 30000 ||
                Date.now() < at ||
                (data.pending && action === 'Check registration status')
              )
                return retry();
              if (action === 'Trade') setOwner(session);
              else setPanel(action === 'Deposit to trade' ? 'deposit' : 'setup');
            } else {
              if (wallet.connected)
                setNotice('This wallet cannot sign the order. Check your Solana connection.');
              setToken(++attempt.current);
              connect.open('solana');
            }
          }}
          style={{
            borderRadius: 10,
            minHeight: 48,
            justifyContent: 'center',
            borderColor: c.accent,
            borderWidth: 1,
            opacity: disabled ? 0.65 : 1,
          }}
        >
          <Text style={{ color: c.accent, textAlign: 'center', fontWeight: '600', fontSize: 15 }}>
            {busy && canTrade ? 'Wallet busy' : action}
          </Text>
        </Pressable>
      </View>
      {canTrade && data && panel === 'setup' && (
        <AccountSetup key={session} data={data} onClose={dismissPanel} />
      )}
      {canTrade && data && panel === 'deposit' && (
        <Move
          owner={data.authority}
          prefill={{ to: 'phoenix' }}
          close={dismissPanel}
          active={active && focused}
          expires={(at ?? 0) + 30000}
          withdrawable={0}
        />
      )}
      {connect.visible && (
        <ConnectionSheet
          visible
          chain={connect.chain}
          onConnected={() => {
            if (attempt.current === token) connect.close();
          }}
          onClose={() => {
            if (attempt.current === token) {
              attempt.current++;
              connect.close();
            }
          }}
        />
      )}
    </>
  );
}
function Connected({
  wallet,
  market,
  ...props
}: Pick<Props, 'market' | 'context' | 'fx' | 'back'> & {
  wallet: ReturnType<typeof useWallet>;
  close: () => void;
}) {
  const [session] = useState(
    () =>
      new Session(
        market,
        wallet.address!,
        client(wallet.address!, market.venueSymbol),
        tradeConnection(wallet.connection),
        wallet.signTransaction as Sign,
      ),
  );
  return <Ticket {...props} session={session} market={market} />;
}
