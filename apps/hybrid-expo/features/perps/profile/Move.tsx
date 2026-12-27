import { useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Modal, Keyboard } from 'react-native';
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
      ((run.phase === 'running' && run.run.failedAt == null && run.run.cancelledAt == null) ||
        run.phase === 'confirming' ||
        (run.run.unknownAt != null && (!run.run.solanaOwner || run.run.solanaOwner === owner))))
  );
}
export function Move({
  owner,
  prefill,
  close,
  expires,
  active,
  withdrawable,
}: {
  expires: number;
  active: boolean;
  withdrawable: number;
  owner: string;
  prefill: MovePrefill;
  close: () => void;
}) {
  const [busy, set] = useState(false);
  const snapshot = useSyncExternalStore(subscribeMoveRun, moveRunSnapshot);
  const owned = snapshot.run?.solanaOwner === owner;
  const receipt = useRef(false);
  const router = useRouter();
  const live = useRef(true);
  const valid = useCallback(
    () =>
      live.current &&
      Date.now() < expires &&
      AppState.currentState !== 'background' &&
      AppState.currentState !== 'inactive',
    [expires],
  );
  useLayoutEffect(() => {
    live.current = active;
    function check() {
      if (!owned && !busy && !valid()) close();
    }
    check();
    const timer = setInterval(check, 500);
    return () => {
      live.current = false;
      clearInterval(timer);
    };
  }, [active, busy, owned, valid, close]);
  function recover() {
    close();
    router.navigate({ pathname: '/', params: { openApp: 'wallet' } });
  }
  // Never expose a second composer against the pre-run V2 balance.
  useLayoutEffect(() => {
    if (owned) receipt.current = true;
    else if (receipt.current) close();
  }, [owned, close]);
  const layer = useRef<(() => void) | null>(null);
  const registerLayer = useCallback((dismiss: (() => void) | null) => { layer.current = dismiss; }, []);
  function dismiss() {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else if (layer.current) layer.current();
    else if (!busy) {
      if (owned && snapshot.phase === 'done') void dismissMoveRun().catch(() => {});
      close();
    }
  }
  return (
    <Modal transparent visible onRequestClose={dismiss}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ActionTray visible title="Move" locked={busy} onDismiss={dismiss}>
          <Composer {...{ registerLayer, owner, prefill, withdrawable, set, profileEntry: { valid, recover } }} />
        </ActionTray>
      </GestureHandlerRootView>
    </Modal>
  );
}

function Composer({
  registerLayer,
  owner,
  prefill,
  withdrawable,
  set,
  profileEntry,
}: {
  registerLayer: (dismiss: (() => void) | null) => void;
  profileEntry: { valid: () => boolean; recover: () => void };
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
      onLayerDismiss={registerLayer}
      phoenixWithdrawable={withdrawable}
      profileEntry={profileEntry}
      onBusyChange={set}
    />
  );
}
