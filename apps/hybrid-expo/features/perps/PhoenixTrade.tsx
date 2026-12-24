import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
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
import { getPhoenixExecutionReadiness } from './phoenix.execution';
import { fetchPhoenixMarket, type PhoenixMarket } from './phoenix.api';
import type { ChartContext } from './PhoenixPriceChart';
import { Ticket } from './trade/Ticket';
import { client } from './trade/client';
import type { Sign } from './trade/execution';
import { Session } from './trade/session';

type Props = {
  market: PhoenixMarket;
  trading: boolean;
  setTrading: (v: boolean) => void;
  dismiss: React.RefObject<() => void>;
  back: React.RefObject<() => void>;
  context: React.RefObject<ChartContext | null>;
  fx: boolean;
  onMarket: (m: PhoenixMarket) => void;
};
export function PhoenixTrade({ market, trading, setTrading, dismiss, back, context, fx, onMarket }: Props) {
  const wallet = useWallet();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const connect = useConnectionSheet('solana');
  const [owner, setOwner] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const attempt = useRef(0);
  const [token, setToken] = useState(0);
  const button = useRef<View>(null);
  const [notice, setNotice] = useState('');
  const session = JSON.stringify([wallet.sessionKey, wallet.address, market.venueSymbol]);
  const readiness = getPhoenixExecutionReadiness({
    ...wallet,
    signAndSendTransaction:
      typeof wallet.signAndSendTransaction === 'function'
        ? (wallet.signAndSendTransaction as import('./phoenix.execution').PhoenixSignAndSendTransactionFn)
        : null,
  });
  const readySigner = focused && typeof wallet.signTransaction === 'function';
  const canTrade = readiness.canTrade && Boolean(wallet.connection) && readySigner;
  const visible = canTrade && owner === session && market.tradeable;
  const close = useCallback(() => {
    setConnected(false);
    setOwner(null);
    setTrading(false);
    requestAnimationFrame(() => {
      button.current?.focus();
      const tag = Platform.OS === 'web' ? null : findNodeHandle(button.current);
      if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
    });
  }, [setTrading]);
  dismiss.current = close;
  useLayoutEffect(() => {
    if (owner && !visible) close();
    else if (visible && !trading) setTrading(true);
  }, [visible, owner, close, setTrading, trading]);
  useEffect(() => {
    if (!connected) return;
    if (canTrade && market.tradeable) {
      setOwner(session);
      setConnected(false);
      return;
    }
    const timer = setTimeout(() => setConnected(false), 5000);
    return () => clearTimeout(timer);
  }, [canTrade, connected, session, market.tradeable]);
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
          disabled={!market.tradeable}
          accessibilityState={{ disabled: !market.tradeable }}
          onPress={() => {
            if (!market.tradeable) return;
            setNotice('');
            if (canTrade) setOwner(session);
            else {
              if (wallet.connected)
                setNotice(readiness.message ?? 'A supported Solana connection is required.');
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
            opacity: market.tradeable ? 1 : 0.5,
          }}
        >
          <Text style={{ color: c.accent, textAlign: 'center', fontWeight: '600', fontSize: 15 }}>Trade</Text>
        </Pressable>
      </View>
      {connect.visible && (
        <ConnectionSheet
          externalOnly
          visible
          chain={connect.chain}
          onConnected={() => {
            if (attempt.current === token) setConnected(true);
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
        wallet.connection!,
        wallet.signTransaction as Sign,
      ),
  );
  return <Ticket {...props} session={session} market={market} />;
}
