/**
 * useWalletSetup — the sheet's wallet creation and activation actions.
 *
 * Moved out of ConnectionSheet.tsx (#737). Signing in with Privy and waiting
 * for (or creating) its wallet is one try; activating the chain finishes it
 * and only then reports connected. A failed setup retries the wallet alone
 * (#316) — a bad OTP code never lands here.
 *
 * Model: docs/modules/wallet/specs/wallet_connectivity.md ("The connection modal")
 */

import { useCallback, type Dispatch, type SetStateAction } from 'react';
import { Alert } from 'react-native';
import * as Haptics from 'expo-haptics';
import { CONNECT_COPY, classifyWalletSetupError, isUserCancelled, type ConnectFlowEvent, type LinkedKind } from '@/features/wallet/components/connect.flow';
import { POLYMARKET_PROVISION_ERROR } from '@/features/polymarket/polymarketConnect';
import type { Chain } from '@/features/chain/chain.contract';
import type { ChainActivation } from '@/features/chain/activation';
import type { usePrivyEvmWallet } from '@/features/chain/usePrivyEvmWallet';
import type { PrivySiwsState } from '@/hooks/usePrivySiws';
import type { PrivyWalletState } from '@/hooks/usePrivyWallet';
import type { useWallet } from '@/hooks/useWallet';

export function useWalletSetup({
  chain,
  dispatch,
  privy,
  evm,
  siws,
  activate,
  onClose,
  onConnected,
  solana,
  busy,
  setBusy,
  setActionError,
}: {
  chain: Chain;
  dispatch: (event: ConnectFlowEvent) => void;
  privy: PrivyWalletState;
  evm: ReturnType<typeof usePrivyEvmWallet>;
  /** The external wallet's SIWS round trip (hooks/usePrivySiws). */
  siws: PrivySiwsState;
  activate: ChainActivation['activate'];
  onClose: () => void;
  onConnected: (() => void) | undefined;
  solana: ReturnType<typeof useWallet>;
  busy: boolean;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setActionError: Dispatch<SetStateAction<string | null>>;
}) {
  const finishActivated = useCallback((kind: LinkedKind) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onConnected?.();
    dispatch({ type: 'wallet_setup_succeeded', linked: kind });
    onClose();
  }, [dispatch, onClose, onConnected]);

  /**
   * Wallet step only. The caller has already signed in. A throw here is a
   * setup failure, never an "Invalid code".
   */
  const runWalletSetup = useCallback(async () => {
    // An email or Google sign-in ends with BOTH embedded wallets (#1073),
    // whichever chain the sheet was opened for: the embedded Solana wallet is
    // waited for (created if dormant) and the embedded EVM wallet provisioned.
    // Both are idempotent, so a retry after a failure never duplicates. The
    // SIWS / wallet-login path never comes through here — external users keep
    // the handleExternalWallet flow below.
    await privy.waitForWallet();
    if (!evm.isProvisioned) await evm.provision();
    await activate(chain);
    finishActivated('privy');
  }, [activate, chain, evm, finishActivated, privy]);

  /**
   * The entry step's Google row (#1079). The existing `useLoginWithOAuth`
   * wrapper (hooks/usePrivyWallet) signs the user in, then the same post-login
   * step as the email path runs — both embedded wallets. Not the email OTP
   * path and not SIWS. A failed login stays on the entry step with one plain
   * message.
   */
  const handleGoogle = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await privy.loginWithGoogle();
    } catch {
      setActionError(CONNECT_COPY.googleLoginFailed);
      setBusy(false);
      return;
    }
    try {
      await runWalletSetup();
    } catch (error: unknown) {
      dispatch({ type: 'wallet_setup_failed', failure: classifyWalletSetupError(error) });
    } finally {
      setBusy(false);
    }
  }, [busy, dispatch, privy, runWalletSetup, setActionError, setBusy]);

  const handleExternalWallet = useCallback(async () => {
    // The wallet row is Sign-In With Solana on every sheet that shows it
    // (#1079), including one opened for 'evm' by a Polymarket gate. The system
    // chooser or browser extension picks the wallet (`connectExternal` resolves
    // its address), then the SIWS round trip signs the Privy session in with
    // that wallet (#948): a wallet-only user gets one Privy account keyed to
    // the address, an existing email/Google user gets the wallet linked onto
    // the session they are in. This path never waits for or creates an
    // embedded Solana wallet — see the scan rule in connect.flow.test.ts and
    // hooks/siwsAuthentication.ts.
    if (busy) return;
    setActionError(null);
    dispatch({ type: 'choose_external' });
    setBusy(true);
    try {
      const address = await solana.connectExternal();
      if (chain === 'evm') {
        // A Polymarket gate opened this sheet: the wallet must sign in here —
        // it becomes the Privy account, never an external EVM transport.
        if (!siws.authenticate) throw new Error('Sign-In With Solana is not available here.');
        if (!address) throw new Error('Sign-In With Solana needs the connected wallet address.');
        await siws.authenticate({ address });
        try {
          // The signed-in part of the #1073/#1074 path on this same account:
          // provision the embedded EVM wallet once and activate 'evm', then
          // close the sheet. The requesting screen's resume effects
          // (setupAfterConnect / pendingComposerSide / profile resume) finish
          // the request. A failed provision is the one existing Alert — the
          // user is signed in now, so tapping the same control again retries
          // on the signed-in path without coming back to this sheet.
          if (!evm.isProvisioned) await evm.provision();
          await activate('evm');
          finishActivated('external');
        } catch {
          Alert.alert(POLYMARKET_PROVISION_ERROR.title, POLYMARKET_PROVISION_ERROR.body);
          onClose();
        }
        return;
      }
      if (siws.authenticate) {
        if (!address) throw new Error('Sign-In With Solana needs the connected wallet address.');
        await siws.authenticate({ address });
      }
      await activate('solana');
      finishActivated('external');
    } catch (error: unknown) {
      if (isUserCancelled(error)) {
        dispatch({ type: 'external_cancelled' });
      } else {
        const message = error instanceof Error && error.message
          ? error.message
          : 'Could not connect that wallet.';
        dispatch({ type: 'external_failed', message });
      }
    } finally {
      setBusy(false);
    }
  }, [activate, busy, chain, dispatch, evm, finishActivated, onClose, setActionError, setBusy, siws, solana]);

  const handleRetryWallet = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    dispatch({ type: 'retry_wallet' });
    try {
      await runWalletSetup();
    } catch (error: unknown) {
      dispatch({ type: 'wallet_setup_failed', failure: classifyWalletSetupError(error) });
    } finally {
      setBusy(false);
    }
  }, [busy, dispatch, runWalletSetup, setActionError, setBusy]);

  return { runWalletSetup, handleGoogle, handleExternalWallet, handleRetryWallet };
}
