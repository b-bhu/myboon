/**
 * Wallet app view — Phoenix "Cancel conditional order" flow (issue #1010,
 * moved unchanged out of PhoenixOrdersTab, where #850 put it).
 *
 * It lives in AppView, not in the tab, because AppView unmounts a tab body
 * when another tab is selected: `cancellingId` and the one-send-at-a-time
 * ref must survive that, or switching to Positions and back to Orders would
 * let a second tap send a second cancel. After a sent cancel it calls
 * `onCancelled` — AppView's `refreshPerp`, which refetches both the
 * Positions and the Orders data — instead of the Orders tab's own retry.
 * All checks, the error strings and the finally block are unchanged.
 */

import { useCallback, useRef, useState } from 'react';

import { buildPhoenixCancelConditionalOrder } from '@/features/perps/phoenix.api';
import { sendPhoenixBuiltTransaction } from '@/features/perps/phoenix.execution';
import { usePhoenixSigner } from './usePhoenixSigner';
import type { WalletPhoenixOrder } from '@myboon/shared/wallet-summary';

export function usePhoenixCancel(onCancelled: () => void): {
  /** Send the cancel for one order; the tab wires it to the card button. */
  cancel: (order: WalletPhoenixOrder) => Promise<void>;
  /** The order id whose cancel is running; null when none. */
  cancellingId: string | null;
  /** Error text of the last failed cancel; null when none. */
  cancelError: string | null;
} {
  const wallet = usePhoenixSigner();
  const signAndSend = wallet.signAndSend;
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // A second tap in the same frame must not send twice, before state lands.
  const runningRef = useRef(false);

  const cancel = useCallback(
    async (order: WalletPhoenixOrder) => {
      if (runningRef.current) return;
      if (!order.canCancel || order.conditionalOrderIndex === null || !order.executionDirection || order.traderPdaIndex === null) {
        setCancelError('This Phoenix order cannot be canceled from this screen yet.');
        return;
      }
      if (!wallet.address || !wallet.connection) {
        setCancelError('Phoenix order cancel requires a connected Solana wallet.');
        return;
      }
      if (!signAndSend) {
        setCancelError('This wallet cannot send Phoenix Solana transactions from the app.');
        return;
      }

      runningRef.current = true;
      setCancellingId(order.id);
      setCancelError(null);
      try {
        const builtTransaction = await buildPhoenixCancelConditionalOrder({
          authority: wallet.address,
          symbol: order.symbol,
          executionDirection: order.executionDirection,
          conditionalOrderIndex: order.conditionalOrderIndex,
          traderPdaIndex: order.traderPdaIndex,
          ...(order.traderSubaccountIndex === null ? {} : { traderSubaccountIndex: order.traderSubaccountIndex }),
        });
        await sendPhoenixBuiltTransaction({
          builtTransaction,
          connection: wallet.connection,
          walletAddress: wallet.address,
          signAndSendTransaction: signAndSend,
        });
        onCancelled();
      } catch (err) {
        setCancelError(err instanceof Error ? err.message : 'Phoenix cancel failed.');
      } finally {
        runningRef.current = false;
        setCancellingId(null);
      }
    },
    [onCancelled, signAndSend, wallet.address, wallet.connection],
  );

  return { cancel, cancellingId, cancelError };
}
