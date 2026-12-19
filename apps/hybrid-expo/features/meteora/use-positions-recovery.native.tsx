import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { PACIFIC_ENV } from '@/features/perps/pacific.config';
import { notifyWalletDataChanged } from '@/features/wallet/wallet.refresh';
import { semantic } from '@/theme';
import {
  createMeteoraExecutionController, createMeteoraPendingStore, createNativeMeteoraPendingStorage,
  type MeteoraPendingExecution,
} from './meteora.execution';
import { assertMeteoraWalletNetwork } from './meteora.network';
import { positionSdk } from './meteora.position-sdk.native';
import { meteoraPositionSync } from './meteora.position-sync';
import { useMeteoraSheet } from './use-meteora-sheet';

const store = createMeteoraPendingStore(createNativeMeteoraPendingStorage());
const controller = createMeteoraExecutionController({
  connection: positionSdk.connection, pendingStore: store, confirmationTimeoutMs: 5_000,
});
const backoff = [2_000, 5_000, 10_000, 20_000, 30_000, 30_000, 30_000];
type Notice = { message: string; review?: MeteoraPendingExecution };

function refreshWallet() {
  positionSdk.clearPoolCache();
  notifyWalletDataChanged();
}

// This is a read-only check on entry, foreground and returning from Manage.
// Reuse the same wallet-wide execution lock and durable records as pool recovery.
export function usePositionsRecovery(wallet: string | null, managing: boolean) {
  const { visible } = useMeteoraSheet();
  const active = visible && !managing && !!wallet;
  const [notice, setNotice] = useState<Notice | null>();
  const [nonce, setNonce] = useState(0);
  const current = useRef<{ isCurrent: () => boolean; pause: () => void; resume: (intent: string) => void } | null>(null);
  const recheck = () => { setNotice(undefined); setNonce(n => n + 1); };
  useEffect(() => {
    if (!active || !wallet) { setNotice(undefined); return; }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watching: string | undefined;
    current.current = {
      isCurrent: () => !cancelled,
      pause: () => clearTimeout(timer),
      resume: intent => {
        if (cancelled) return;
        watching = intent;
        void check(wallet, 0);
      },
    };
    async function check(address: string, attempt: number) {
      try {
        const pending = await store.findActive(address, 'mainnet-beta');
        if (cancelled) return;
        if (!pending) { setNotice(null); return; }
        assertMeteoraWalletNetwork(PACIFIC_ENV === 'testnet' ? 'devnet' : 'mainnet-beta');
        setNotice({ message: 'Checking your last Meteora transaction…' });
        const outcome = await controller.recover(pending, {
          walletAddress: address, network: 'mainnet-beta',
          inspectCreate: record => positionSdk.inspectPreparedCreate(record),
          reconcile: context => positionSdk.isExecutionResourceVisible(context),
        });
        if (outcome.status === 'complete' || outcome.status === 'expired_before_submit' || outcome.status === 'onchain_failed') {
          if (outcome.status === 'complete' && pending.resourceAddress &&
              ['create_position', 'close_position', 'zap_in'].includes(pending.action)) {
            meteoraPositionSync.confirmed({
              wallet: address, pool: pending.poolAddress, address: pending.resourceAddress,
              state: pending.action === 'close_position' ? 'closed' : 'opened', signature: outcome.signatures.at(-1),
            });
          }
          refreshWallet();
          if (!cancelled) setNotice(null);
          return;
        }
        if (cancelled) return;
        const retained = outcome.pending;
        if (retained && outcome.error?.code !== 'DUPLICATE_ACTIVE_INTENT' && await controller.canReviewHandoff(retained)) {
          if (cancelled) return;
          setNotice({ message: retained.status === 'confirmed_syncing'
            ? 'Finalized on Solana. Position details are still unavailable.'
            : 'Check your wallet activity before continuing.', review: retained });
          if (watching !== retained.intentId) return;
        } else if (!cancelled) setNotice({ message: outcome.status === 'confirmed_syncing'
          ? 'Confirmed on Solana. Checking position…' : 'Waiting for the last wallet transaction. Nothing was resent.' });
      } catch {
        if (!cancelled) setNotice({ message: 'Could not verify your last transaction.' });
      }
      const delay = backoff[attempt];
      if (!cancelled && delay) timer = setTimeout(() => void check(address, attempt + 1), delay);
    }
    void check(wallet, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, wallet, nonce]);

  const review = notice?.review;
  function acknowledge(record: MeteoraPendingExecution) {
    const poll = current.current;
    if (!poll?.isCurrent()) return;
    // Keep the reviewed snapshot stable while the confirmation dialog is open.
    poll.pause();
    const finalized = record.status === 'confirmed_syncing';
    const count = record.steps.filter(step => step.status === 'confirmed').length;
    const target = record.resourceAddress ?? record.poolAddress;
    Alert.alert('Review ' + record.action.replace(/_/g, ' '),
      target + '\n\n' + count + ' of ' + record.totalSteps + ' transactions confirmed here. ' +
      (finalized ? 'Every transaction finalized. Position details could not be verified. ' :
        'The signing window expired. Other steps may have completed. ') +
      'Check wallet history and balances. ' +
      'Clearing this hold does not undo or resend anything. Repeating the action could move funds twice.',
      [{ text: 'Keep checking', style: 'cancel', onPress: () => poll.resume(record.intentId) }, {
        text: 'I checked. Clear hold', onPress: async () => {
          if (!poll.isCurrent()) return;
          setNotice({ message: finalized ? 'Verifying signatures…' : 'Verifying expiry…' });
          try {
            if (await controller.releaseReviewedHandoff(record, poll.isCurrent)) refreshWallet();
          } catch {
            // An unsuccessful verification retains the lock. Re-read it below.
          }
          if (poll.isCurrent()) recheck();
        },
      }]);
  }
  return {
    blocked: active && notice !== null,
    notice: active && notice ? <View style={{ gap: 6, paddingVertical: 8 }}>
      <Text accessibilityLiveRegion="polite" style={{ color: semantic.text.primary }}>{notice.message}</Text>
      <Pressable hitSlop={6} accessibilityRole="button" onPress={() => review ? acknowledge(review) : recheck()}>
        <Text style={{ color: semantic.text.primary, fontWeight: '700' }}>{review ? 'Review transaction' : 'Check again'}</Text>
      </Pressable>
    </View> : null,
  };
}
