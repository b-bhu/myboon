/**
 * Send slider state machine — issue #825.
 *
 * Runs the #824 transfer when the person swipes, and again with the same
 * inputs when they retry after a failure. Nothing is signed before a swipe:
 * `send` is only called by the slider. Also plans the recipient's USDC account
 * rent so the panel can show it before the swipe.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Connection, type Transaction } from '@solana/web3.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SOLANA_RPC } from '@/features/perps/pacific.config';
import { useWallet } from '@/hooks/useWallet';
import { notifyWalletDataChanged } from '@/features/wallet/wallet.refresh';
import { checkUnresolvedSend, readSavedSend, planSendUsdc, sendUsdcOnSolana } from '@/features/wallet/send-transfer';
import type { SendStage } from '@/features/wallet/send-panel.state';

export interface SendTransferInputs {
  fromAddress: string | null;
  /** Null until the address is valid. */
  toAddress: string | null;
  /** Null until the amount is a positive number. */
  amountAtomic: string | null;
  balanceAtomic: string | null;
  /** The slider is on: valid address and an amount within a known balance. */
  ready: boolean;
  /** Called when a send is confirmed, in the same update that shows done (#1120). */
  onConfirmed?: (recovered: boolean) => void;
}

export function useSendTransfer({
  fromAddress,
  toAddress,
  amountAtomic,
  balanceAtomic,
  ready,
  onConfirmed,
}: SendTransferInputs) {
  const wallet = useWallet();
  const connection = useMemo(
    () => wallet.connection ?? new Connection(SOLANA_RPC, { commitment: 'confirmed' }),
    [wallet.connection],
  );
  const [stage, setStage] = useState<SendStage>('idle');
  const [tookSeconds, setTookSeconds] = useState(1);
  const [rentLamports, setRentLamports] = useState<number | null>(null);
  const runningRef = useRef(false);

  const recovered = useRef(false);
  useEffect(() => {
    recovered.current = false;
    if (!fromAddress || !toAddress || !amountAtomic) return;
    let stale = false;
    void readSavedSend({ storage: AsyncStorage, fromAddress, toAddress, amountAtomic }).then(record => {
      if (!stale && record && !runningRef.current) {
        recovered.current = true;
        setStage('checking');
      }
    }).catch(() => {
      if (!stale && !runningRef.current) setStage('checking');
    });
    return () => { stale = true; };
  }, [fromAddress, toAddress, amountAtomic]);

  // The rent line shows before the swipe. It is planned from the address and
  // amount only, so a balance refresh after a send does not change it (#1120).
  useEffect(() => {
    setRentLamports(null);
    if (!fromAddress || !toAddress || !amountAtomic) return;
    let cancelled = false;
    planSendUsdc({
      fromAddress,
      toAddress,
      amountAtomic,
      balanceAtomic: amountAtomic,
      connection,
    })
      .then((plan) => {
        if (!cancelled) setRentLamports(plan.needsRecipientAccount ? plan.rentLamports : null);
      })
      .catch(() => {
        if (!cancelled) setRentLamports(null);
      });
    return () => {
      cancelled = true;
    };
  }, [amountAtomic, connection, fromAddress, toAddress]);

  // Only a user edit (amount, address, chip, paste) calls this, so a receipt
  // stays up while the balance refetches (#1120). A pending or checking send
  // is never reset from here (#1122).
  const reset = useCallback(() => {
    setStage((current) => (current === 'done' || current === 'failed' ? 'idle' : current));
  }, []);

  const signTransaction = wallet.signTransaction as
    | ((transaction: Transaction) => Promise<Transaction>)
    | null;

  const send = useCallback(async () => {
    if (
      runningRef.current ||
      !ready ||
      !fromAddress ||
      !toAddress ||
      !amountAtomic ||
      balanceAtomic === null ||
      !signTransaction
    ) {
      return;
    }
    runningRef.current = true;
    recovered.current = false;
    setStage('pending');
    const startedAt = Date.now();
    try {
      const result = await sendUsdcOnSolana({
        storage: AsyncStorage,
        onRecovery: () => { recovered.current = true; },
        fromAddress,
        toAddress,
        amountAtomic,
        balanceAtomic,
        connection,
        signTransaction,
      });
      if (result.status === 'confirmed') {
        setTookSeconds(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
        setStage('done');
        onConfirmed?.(recovered.current);
        notifyWalletDataChanged();
      } else if (result.status === 'cancelled') {
        // The person turned the signature down: nothing was sent, back to the swipe.
        setStage('idle');
      } else if (result.status === 'unknown') {
        // The network may have the transfer: check it, never send it again (#1122).
        setStage('checking');
      } else {
        setStage('failed');
      }
    } catch {
      setStage('checking');
    } finally {
      runningRef.current = false;
    }
  }, [amountAtomic, balanceAtomic, connection, fromAddress, onConfirmed, ready, signTransaction, toAddress]);

  // The check tap (#1122): asks the chain about the unresolved send. It never
  // builds, signs or sends. Still unknown keeps the checking state.
  const check = useCallback(async () => {
    if (runningRef.current || !fromAddress || !toAddress || !amountAtomic) return;
    runningRef.current = true;
    try {
      const result = await checkUnresolvedSend({ storage: AsyncStorage, fromAddress, toAddress, amountAtomic, connection });
      if (result?.status === 'confirmed') {
        setStage('done');
        onConfirmed?.(recovered.current);
        notifyWalletDataChanged();
      } else if (!result) {
        setStage('idle');
      } else if (result.status === 'failed') {
        setStage('failed');
      }
    } catch {
      // The check never throws by design; if it somehow does, stay checking.
    } finally {
      runningRef.current = false;
    }
  }, [amountAtomic, connection, fromAddress, onConfirmed, toAddress]);

  return { stage, send, check, reset, tookSeconds, rentLamports, canSign: signTransaction !== null };
}
