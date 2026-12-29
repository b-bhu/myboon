import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLayoutEffect } from 'react';
import { AppState } from 'react-native';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { isPolymarketPreviewEnabled } from './navigationSession';
import { monitorAlerts } from './watchAlertMonitor';

export function AlertListener() {
  return isPolymarketPreviewEnabled() ? <Foreground /> : null;
}

function Foreground() {
  const { signer, tradingAddress, client } = usePolymarketWallet();
  const wallet = signer?.descriptor.address;
  const secure = client?.account.wallet.toLowerCase() === tradingAddress?.toLowerCase() ? client : null;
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
