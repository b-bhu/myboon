/**
 * useSheetDisconnect — log out and disconnect for the connected sheet.
 *
 * Moved out of ConnectionSheet.tsx (#737). Disconnecting clears the OTP
 * session so a reopened sheet starts fresh; an external disconnect is a full
 * sign-out (#947): adapter disconnect, chain deactivation, then Privy logout —
 * the same runFullSignOut the Privy-linked logout uses.
 *
 * Model: docs/modules/wallet/specs/wallet_connectivity.md ("The connection modal")
 */

import { useCallback, type Dispatch, type SetStateAction } from 'react';
import { runFullSignOut, selectMwaDisconnect } from '@/features/wallet/signOut';
import type { Chain } from '@/features/chain/chain.contract';
import type { ChainActivation } from '@/features/chain/activation';
import { type ConnectFlowEvent, type ConnectFlowState } from '@/features/wallet/components/connect.flow';
import type { PrivyWalletState } from '@/hooks/usePrivyWallet';
import type { useWallet } from '@/hooks/useWallet';

export function useSheetDisconnect({
  flow,
  dispatch,
  privy,
  solana,
  chain,
  deactivate,
  onClose,
  busy,
  setBusy,
  setActionError,
  resetEmail,
}: {
  flow: ConnectFlowState;
  dispatch: (event: ConnectFlowEvent) => void;
  privy: PrivyWalletState;
  solana: ReturnType<typeof useWallet>;
  chain: Chain;
  deactivate: ChainActivation['deactivate'];
  onClose: () => void;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setActionError: Dispatch<SetStateAction<string | null>>;
  resetEmail: () => void;
}) {
  const handleLogout = useCallback(async (switchMethod = false) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await privy.disconnect(selectMwaDisconnect(solana));
      resetEmail();
      dispatch({ type: 'logout' });
      if (!switchMethod) onClose();
    } catch {
      setActionError('Could not log out. Please try again.');
    } finally {
      setBusy(false);
    }
  }, [busy, dispatch, onClose, privy, setActionError, setBusy, resetEmail, solana]);

  const confirmDisconnect = useCallback(async () => {
    if (busy || !flow.linked) return;
    setBusy(true);
    setActionError(null);
    try {
      if (flow.linked === 'external') {
        // One shared sign-out (#947): adapter disconnect, clear the Solana
        // activation, then Privy logout. A failed adapter disconnect still
        // logs out — that order is locked by signOut.mwa.test.ts.
        await runFullSignOut({
          disconnectMwa: selectMwaDisconnect(solana),
          clearActivation: () => deactivate('solana'),
          logout: privy.disconnect,
        });
      } else if (privy.isPrivyUser) {
        await privy.disconnect(selectMwaDisconnect(solana));
      } else if (solana.disconnect) {
        await solana.disconnect();
        await deactivate(chain);
      }
      resetEmail();
      dispatch({ type: 'disconnected' });
      onClose();
    } catch {
      setActionError('Could not disconnect. Please try again.');
    } finally {
      setBusy(false);
    }
  }, [busy, chain, deactivate, dispatch, flow.linked, onClose, privy, setActionError, setBusy, resetEmail, solana]);

  return { handleLogout, confirmDisconnect };
}
