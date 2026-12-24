import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Modal, Keyboard } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ActionTray } from '@/components/ui/ActionTray';
import { MovePanel } from '@/features/wallet/components/MovePanel';
import { useWalletBusy } from '@/features/wallet/wallet-visibility';
import { dismissMoveRun, moveRunSnapshot, subscribeMoveRun } from '@/features/wallet/move/move-run-store';
import { summaryEvmAddress } from '@/features/wallet/wallet-summary-evm';
import { usePrivyEvmWallet } from '@/features/chain/usePrivyEvmWallet';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import type { MovePrefill } from '@/features/wallet/move-prefill';
export function useBusy(owner: string) {
  const home = useWalletBusy();
  const run = useSyncExternalStore(subscribeMoveRun, moveRunSnapshot);
  return (
    home ||
    (!!run.run &&
      (!run.run.solanaOwner || run.run.solanaOwner === owner) &&
      (run.phase === 'running' || run.phase === 'confirming' || run.run.unknownAt != null))
  );
}
export function Move({
  owner,
  prefill,
  close,
  withdrawable,
}: {
  withdrawable: number;
  owner: string;
  prefill: MovePrefill;
  close: () => void;
}) {
  const [busy, set] = useState(false);
  const snapshot = useSyncExternalStore(subscribeMoveRun, moveRunSnapshot);
  const owned = snapshot.run?.solanaOwner === owner;
  const receipt = useRef(false);
  // Never expose a second composer against the pre-run V2 balance.
  useLayoutEffect(() => {
    if (owned) receipt.current = true;
    else if (receipt.current) close();
  }, [owned, close]);
  function dismiss() {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else if (!busy) {
      if (owned && snapshot.phase === 'done') void dismissMoveRun().catch(() => {});
      close();
    }
  }
  return (
    <Modal transparent visible onRequestClose={dismiss}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ActionTray visible title="Move" locked={busy} onDismiss={dismiss}>
          <Composer {...{ owner, prefill, withdrawable, set }} />
        </ActionTray>
      </GestureHandlerRootView>
    </Modal>
  );
}

function Composer({
  owner,
  prefill,
  withdrawable,
  set,
}: {
  owner: string;
  prefill: MovePrefill;
  withdrawable: number;
  set: (busy: boolean) => void;
}) {
  // The panel reads app-side prefills once, during mount.
  const [initial, consume] = useState<MovePrefill | undefined>(prefill);
  useEffect(() => consume(undefined), []);

  const poly = usePolymarketWallet(),
    evm = usePrivyEvmWallet();
  const address = summaryEvmAddress(
    poly.isReady && evm.address && poly.polygonAddress?.toLowerCase() === evm.address.toLowerCase()
      ? poly.tradingAddress
      : null,
  );
  return (
    <MovePanel
      solanaAddress={owner}
      evmAddress={address}
      prefill={initial}
      phoenixWithdrawable={withdrawable}
      onBusyChange={set}
    />
  );
}
