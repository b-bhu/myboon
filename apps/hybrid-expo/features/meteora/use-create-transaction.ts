import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { MeteoraFreshness } from '@myboon/shared/meteora';
import type { useWallet } from '@/hooks/useWallet';
import { notifyWalletDataChanged } from '@/features/wallet/wallet.refresh';
import type { MeteoraExecutionUpdate, MeteoraOperationState, MeteoraPhaseTwoAdapter } from './meteora.form';
import type { MeteoraPositionReview } from './meteora.review';
import { meteoraPositionSync } from './meteora.position-sync';
import { meteoraContextWallet, walletCanSend } from './meteora.wallet-send';
import { usePositionsRecovery } from './use-positions-recovery';

type Outcome = { kind: 'submitted' | 'partial' | 'error' | 'syncing'; message: string };
type Submission = {
  review: MeteoraPositionReview;
  state: MeteoraOperationState;
  step?: Pick<MeteoraExecutionUpdate, 'currentStep' | 'totalSteps'>;
  outcome?: Outcome;
};

/** Own one swipe through confirmation. Recovery only inspects persisted submissions. */
export function useCreateTransaction(
  adapter: Pick<MeteoraPhaseTwoAdapter, 'execute'>,
  walletRef: RefObject<ReturnType<typeof useWallet>>,
  poolAddress: string | undefined,
) {
  const wallet = walletRef.current;
  const address = wallet.connected ? wallet.address : null;
  const scope = useMemo(() => ({ address, poolAddress }), [address, poolAddress]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const recovery = usePositionsRecovery(address, running, (record, status) => {
    if (!['create_position', 'zap_in'].includes(record.action) ||
        record.walletAddress !== address || record.poolAddress !== poolAddress) return;
    setSubmission(previous => {
      if (!previous?.outcome || previous.review.preview.id !== record.intentId) return previous;
      if (status === 'complete') return { review: previous.review, state: 'success' };
      return { review: previous.review, state: 'error', outcome: {
        kind: 'error', message: status === 'onchain_failed'
          ? 'The transaction failed on Solana.' : 'The signing window expired before submission.',
      } };
    });
  });
  useEffect(() => { setSubmission(null); }, [scope]);

  async function submit(review: MeteoraPositionReview, freshness: MeteoraFreshness, onCancelled: (message: string) => void) {
    if (runningRef.current || submission || recovery.blocked || !address || !walletCanSend(wallet) ||
      review.walletAddress !== address || poolAddress !== review.pool.address || currentScope.current !== scope) return;

    runningRef.current = true;
    setRunning(true);
    setSubmission({ review, state: 'building' });
    const { pool, preview } = review;
    const isCurrent = () => currentScope.current === scope && walletRef.current.address === address;
    let confirmed = false;
    const publish = (position: string, signature?: string) => {
      if (confirmed) return;
      confirmed = true;
      setSubmission({ review, state: 'success' });
      meteoraPositionSync.created({ wallet: address, pool: pool.address, address: position, signature }, pool.pair, preview);
      notifyWalletDataChanged();
    };
    try {
      const result = await adapter.execute({
        pool, poolFreshness: freshness, walletAddress: address, wallet: meteoraContextWallet(wallet),
        connection: wallet.connection, getWalletSnapshot: () => meteoraContextWallet(walletRef.current),
      }, preview, update => {
        if (!isCurrent() || confirmed) return;
        const opened = update.confirmedPosition;
        if (opened && opened.pool === pool.address && opened.wallet === address) {
          publish(opened.address, opened.signature);
        } else {
          setSubmission({ review, state: update.state === 'success' ? 'syncing' : update.state,
            step: { currentStep: update.currentStep, totalSteps: update.totalSteps } });
        }
      });
      // An early receipt can be dismissed while reconciliation is still running.
      // Never reopen it or offer a second deposit after confirmation.
      if (!isCurrent() || confirmed) return;
      if (result.state === 'cancelled') {
        setSubmission(null);
        onCancelled(result.message);
      } else if (result.state === 'confirmed' || result.state === 'syncing') {
        if (result.resourceAddress) publish(result.resourceAddress, result.signature);
        else {
          notifyWalletDataChanged();
          setSubmission({ review, state: 'syncing', outcome: { kind: 'syncing', message: result.message } });
        }
      } else {
        setSubmission({ review, state: result.state, outcome: { kind: result.state, message: result.message } });
      }
    } catch (error) {
      if (!isCurrent() || confirmed) return;
      const message = error instanceof Error ? error.message : 'The transaction could not be completed';
      setSubmission({ review, state: 'error', outcome: { kind: 'error', message } });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }

  return { submit, running, runningRef, recovery, submission, reset: () => setSubmission(null) };
}
