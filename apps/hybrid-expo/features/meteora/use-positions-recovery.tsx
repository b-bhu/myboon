import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, Text, View } from 'react-native';
import { PACIFIC_ENV } from '@/features/perps/pacific.config';
import { notifyWalletDataChanged } from '@/features/wallet/wallet.refresh';
import { semantic } from '@/theme';
import {
  createMeteoraExecutionController, createMeteoraPendingStore, createMeteoraPendingStorage,
  type MeteoraPendingExecution,
} from './meteora.execution';
import { assertMeteoraWalletNetwork } from './meteora.network';
import { isPositionSyncOnly } from './meteora.pending';
import { positionSdk } from './meteora.position-sdk.native';
import { meteoraPositionSync } from './meteora.position-sync';
import { useMeteoraSheet } from './use-meteora-sheet';

const store = createMeteoraPendingStore(createMeteoraPendingStorage());
const controller = createMeteoraExecutionController({
  connection: positionSdk.connection, pendingStore: store, confirmationTimeoutMs: 5_000,
});
const backoff = [2_000, 5_000, 10_000, 20_000, 30_000, 30_000, 30_000];
type Notice = { message: string; review?: MeteoraPendingExecution };
type Recovery = { wallet: string; blocked: boolean; syncingPositions: string[]; notice?: Notice };
const waiting = { blocked: true, syncingPositions: [] };

function refreshWallet() {
  positionSdk.clearPoolCache();
  notifyWalletDataChanged();
}

// This is a read-only check on entry, foreground and returning from Manage.
// Reuse the same wallet-wide execution lock and durable records as pool recovery.
export function usePositionsRecovery(
  wallet: string | null, paused: boolean,
  onResolved?: (record: MeteoraPendingExecution, status: 'complete' | 'expired_before_submit' | 'onchain_failed') => void,
) {
  const resolved = useRef(onResolved);
  resolved.current = onResolved;
  const { visible } = useMeteoraSheet();
  const active = visible && !paused && !!wallet;
  const [result, setResult] = useState<Recovery>();
  const state = result?.wallet === wallet ? result : undefined;
  const notice = active ? state?.notice : undefined;
  const [nonce, setNonce] = useState(0);
  const current = useRef<{ isCurrent: () => boolean; pause: () => void; resume: (intent: string) => void } | null>(null);
  const recheck = () => { setResult(undefined); setNonce(n => n + 1); };
  useEffect(() => {
    if (!active || !wallet) { setResult(undefined); return; }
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
      let scope: Pick<Recovery, 'blocked' | 'syncingPositions'> = waiting;
      function show(notice?: Notice) {
        if (!cancelled) setResult({ wallet: address, ...scope, notice });
      }
      function locks(records: MeteoraPendingExecution[]) {
        return {
          blocked: records.some(record => !isPositionSyncOnly(record)),
          syncingPositions: records.filter(isPositionSyncOnly).map(record => record.resourceAddress!),
        };
      }
      try {
        const records = await store.list(address, 'mainnet-beta');
        if (cancelled) return;
        scope = locks(records);
        if (!records.length) return show();
        assertMeteoraWalletNetwork(PACIFIC_ENV === 'testnet' ? 'devnet' : 'mainnet-beta');
        show({ message: scope.blocked ? 'Checking your last Meteora transaction…' : 'Updating confirmed positions…' });
        const remaining: MeteoraPendingExecution[] = [];
        const candidates = new Set<MeteoraPendingExecution>();
        for (const pending of records) {
          if (cancelled) break;
          const outcome = await controller.recover(pending, {
            walletAddress: address, network: 'mainnet-beta',
            inspectCreate: record => positionSdk.inspectPreparedCreate(record),
            reconcile: context => positionSdk.isExecutionResourceVisible(context),
          }).catch(() => null);
          if (!outcome) {
            remaining.push(pending);
            continue;
          }
          if (outcome.status === 'complete' || outcome.status === 'expired_before_submit' || outcome.status === 'onchain_failed') {
            if (outcome.status === 'complete' && pending.resourceAddress &&
                ['create_position', 'close_position', 'zap_in'].includes(pending.action)) {
              meteoraPositionSync.confirmed({
                wallet: address, pool: pending.poolAddress, address: pending.resourceAddress,
                state: pending.action === 'close_position' ? 'closed' : 'opened', signature: outcome.signatures.at(-1),
              });
            }
            // A terminal recovery removes its durable record. The matching
            // sheet still needs the result if polling paused in the meantime.
            resolved.current?.(pending, outcome.status);
            continue;
          }
          const retained = outcome.pending ?? pending;
          remaining.push(retained);
          if (outcome.pending && outcome.error?.code !== 'DUPLICATE_ACTIVE_INTENT') candidates.add(retained);
        }
        if (remaining.length < records.length) refreshWallet();
        if (cancelled) return;
        scope = locks(remaining);
        if (!remaining.length) return show();
        // Do not ask the user to clear an older position receipt while an
        // unresolved submission still holds the whole wallet.
        let review: MeteoraPendingExecution | undefined;
        for (const record of candidates) {
          if (cancelled) return;
          if (scope.blocked && isPositionSyncOnly(record)) continue;
          if (await controller.canReviewHandoff(record).catch(() => false)) {
            review = record;
            break;
          }
        }
        if (cancelled) return;
        if (review) {
          show({ message: review.status === 'confirmed_syncing'
            ? 'Finalized on Solana. Position details are still unavailable.'
            : 'Check your wallet activity before continuing.', review });
          if (watching !== review.intentId && remaining.length === 1) return;
        } else show({ message: scope.blocked
          ? 'Waiting for the last wallet transaction. Nothing was resent.' : 'Confirmed on Solana. Checking position…' });
      } catch {
        show({ message: scope.blocked ? 'Could not verify your last transaction.' : 'Could not refresh a confirmed position.' });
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
    const title = 'Review ' + record.action.replace(/_/g, ' ');
    const warning = target + '\n\n' + count + ' of ' + record.totalSteps + ' transactions confirmed here. ' +
      (finalized ? 'Every transaction finalized. Position details could not be verified. ' :
        'The signing window expired. Other steps may have completed. ') +
      'Check wallet history and balances. ' +
      'Clearing this hold does not undo or resend anything. Repeating the action could move funds twice.';
    const resume = () => poll.resume(record.intentId);
    const release = async () => {
      if (!poll.isCurrent()) return;
      setResult(previous => previous && { ...previous, notice: { message: finalized ? 'Verifying signatures…' : 'Verifying expiry…' } });
      try {
        if (await controller.releaseReviewedHandoff(record, poll.isCurrent)) refreshWallet();
      } catch {
        // Only a successful verification may remove the persisted hold.
      }
      if (poll.isCurrent()) recheck();
    };
    if (Platform.OS === 'web') {
      if (window.confirm(title + '\n' + warning + '\nI checked my wallet. Clear hold?')) void release();
      else resume();
      return;
    }
    Alert.alert(title, warning, [
      { text: 'Keep checking', style: 'cancel', onPress: resume },
      { text: 'I checked. Clear hold', onPress: release },
    ]);
  }
  return {
    blocked: active && (state?.blocked ?? true),
    syncingPositions: active ? state?.syncingPositions ?? [] : [],
    recheck,
    message: notice?.message,
    notice: active && notice ? <View style={{ gap: 6, paddingVertical: 8 }}>
      <Text accessibilityLiveRegion="polite" style={{ color: semantic.text.primary }}>{notice.message}</Text>
      <Pressable hitSlop={6} accessibilityRole="button" onPress={() => review ? acknowledge(review) : recheck()}>
        <Text style={{ color: semantic.text.primary, fontWeight: '700' }}>{review ? 'Review transaction' : 'Check again'}</Text>
      </Pressable>
    </View> : null,
  };
}
