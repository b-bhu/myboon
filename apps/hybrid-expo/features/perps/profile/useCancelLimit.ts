import { useLayoutEffect, useRef, useState } from 'react';
import { useWallet } from '@/hooks/useWallet';
import { call } from '../trade/client';
import { profileClient } from './actionClient';
import { profileReceipts, reconcileProfileAction, submitProfileAction } from './profileActions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Envelope, Sign } from '../trade/execution';
import type { Order, Markets } from './model';

type Built = Envelope & {
  account: { authority: string; traderPdaIndex: number; traderSubaccountIndex: number };
  cancellation: ReturnType<typeof target>;
};
function target(o: Order) {
  return {
    symbol: o.symbol,
    subaccountIndex: o.child,
    side: o.side,
    orderSequenceNumber: o.id,
    priceTicks: o.priceTicks,
    sizeRemainingLots: o.sizeRemainingLots,
  };
}

export function useCancelLimit(
  owner: string,
  refresh: () => void,
  visible: boolean,
  markets: Markets,
  epoch: number,
) {
  const wallet = useWallet();
  const [running, setRunning] = useState<string>();
  const [message, report] = useState('');
  const lock = useRef(false);
  const active = useRef(false);
  const available = visible && wallet.address === owner && !!wallet.signTransaction && !wallet.isPreparing;
  useLayoutEffect(() => {
    active.current = available;
    return () => {
      active.current = false;
    };
  }, [available]);

  const [recoveryMessage, notify] = useState('');
  const [recovering, setRecovering] = useState(false);
  const latest = useRef({ markets, refresh, connection: wallet.connection });
  useLayoutEffect(() => {
    latest.current = { markets, refresh, connection: wallet.connection };
  });
  useLayoutEffect(() => {
    if (!available) return;
    let current = true;
    async function resume() {
      const store = profileReceipts(AsyncStorage, owner);
      const pending = await store.load();
      if (!current || !pending || lock.current) return;
      setRecovering(true);
      notify(pending.kind === 'cancel' ? 'Checking your cancellation…' : 'Checking TP/SL…');
      const ctx = profileClient(
        owner,
        latest.current.connection,
        () => current,
        () => latest.current.markets,
      );
      const status = await reconcileProfileAction(ctx, pending);
      if (!current) return;
      notify(status);
      const remaining = await store.load();
      if (current && !remaining) latest.current.refresh();
    }
    void resume()
      .catch(() => {
        if (current) notify('Unable to check your last request. Pull to refresh.');
      })
      .finally(() => {
        if (current) setRecovering(false);
      });
    return () => {
      current = false;
    };
  }, [owner, available, epoch]);

  async function cancel(o: Order) {
    if (!active.current || recovering || lock.current || o.exit || o.state !== 'active') return;
    lock.current = true;
    setRunning(o.key);
    report('');
    notify('');
    let sent = false;
    try {
      const selected = target(o);
      const ctx = profileClient(
        owner,
        wallet.connection,
        () => active.current,
        () => latest.current.markets,
      );
      const message = await submitProfileAction(
        ctx,
        { kind: 'cancel', subaccountIndex: o.child, symbol: o.symbol, orderSequenceNumber: o.id },
        async () => {
          const built = await call<Built>('cancel', { authority: owner, ...selected });
          if (
            built.account?.authority !== owner ||
            built.account.traderPdaIndex !== 0 ||
            built.account.traderSubaccountIndex !== o.child ||
            Object.entries(selected).some(
              ([key, value]) => built.cancellation?.[key as keyof typeof selected] !== value,
            )
          )
            throw Error('Order details changed. Refresh your orders.');
          return built;
        },
        wallet.signTransaction as Sign,
        () => {
          sent = true;
          report('Cancellation submitted. Checking the remaining order…');
        },
      );
      report(message);
    } catch (error) {
      report(
        sent
          ? 'Cancellation unverified. Check orders and fills before retrying.'
          : error instanceof Error
            ? error.message
            : 'Could not cancel. Refresh your orders.',
      );
    } finally {
      lock.current = false;
      setRunning(undefined);
      refresh();
    }
  }
  return { cancel, running, available: available && !recovering, message, recoveryMessage };
}
