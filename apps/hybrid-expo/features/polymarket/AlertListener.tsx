import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLayoutEffect } from 'react';
import { AppState } from 'react-native';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { isPolymarketPreviewEnabled } from './navigationSession';
import { monitorAlerts } from './watchAlertMonitor';
import { matchesOwner } from './operationRecovery';

export function AlertListener() {
  return isPolymarketPreviewEnabled() ? <Foreground /> : null;
}

function Foreground() {
  const { signer, tradingAddress, client, polygonAddress, isReady } = usePolymarketWallet();
  const wallet = signer?.descriptor.address;
  const secure = isReady && wallet && tradingAddress && client && polygonAddress?.toLowerCase() === wallet.toLowerCase() &&
    matchesOwner(client, { signer: wallet, wallet: tradingAddress }) ? client : null;
  useLayoutEffect(() => {
    if (!wallet) return;
    let stop: (() => void) | undefined;
    const sync = (state: string) => {
      if (state === 'active') stop ??= monitorAlerts(AsyncStorage, wallet, secure);
      else { stop?.(); stop = undefined; }
    };
    const subscription = AppState.addEventListener('change', sync);
    sync(AppState.currentState);
    return () => { subscription.remove(); stop?.(); };
  }, [wallet, secure]);
  return null;
}
