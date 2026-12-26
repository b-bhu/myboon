import { useLayoutEffect, useRef, useState } from 'react';
import { useWallet } from '@/hooks/useWallet';
import { call, client, tradeConnection } from '../trade/client';
import {
  DeliveryUnknown,
  finalizedUpdates,
  signAndDispatch,
  type Envelope,
  type Sign,
} from '../trade/execution';
import type { Order } from './model';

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

export function useCancelLimit(owner: string, refresh: () => void, visible: boolean) {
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

  async function cancel(o: Order) {
    if (!active.current || lock.current || o.exit || o.state !== 'active') return;
    lock.current = true;
    setRunning(o.key);
    report('');
    let signature = '';
    try {
      const selected = target(o);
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
      const rpc = tradeConnection(wallet.connection);
      await signAndDispatch(
        built,
        owner,
        rpc,
        wallet.signTransaction as Sign,
        () => active.current,
        async () => {},
        (sig) => {
          signature = sig;
        },
      ).catch((error) => {
        if (!(error instanceof DeliveryUnknown)) throw error;
      });
      report('Cancellation submitted. Checking the remaining order…');
      const api = client(owner, o.symbol);
      for await (const state of finalizedUpdates(
        rpc,
        built.expiry,
        () => api.read(signature),
        () => active.current,
      )) {
        if (state.authority !== owner || state.traderPdaIndex !== 0) break;
        if (state.confirmation === 'failed') {
          report('Cancellation failed. Check the remaining order.');
          return;
        }
        if (state.confirmation === 'finalized' && !state.pending) {
          report('Cancellation transaction finalized. Check orders and any fills.');
          return;
        }
      }
      report('Cancellation not confirmed. Check orders and fills.');
    } catch (error) {
      report(
        signature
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
  return { cancel, running, available, message };
}
