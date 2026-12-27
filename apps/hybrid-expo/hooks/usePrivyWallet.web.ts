/**
 * Web usePrivyWallet — same `PrivyWalletState` as hooks/usePrivyWallet.ts, built
 * on `@privy-io/react-auth` instead of `@privy-io/expo`.
 *
 * Same dormancy rule as native: the provider runs with `createOnLogin: 'off'`
 * on both chains (providers/PrivyProvider.web.tsx), so logging in creates
 * nothing. The embedded Solana wallet is created from `waitForWallet()`, which
 * callers reach only from an explicit Solana-connect intent.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  useLoginWithEmail,
  useLoginWithOAuth,
  usePrivy,
} from '@privy-io/react-auth';
import {
  useCreateWallet as useCreateSolanaWallet,
  useSignMessage as useSignSolanaMessage,
  useSignTransaction as useSignSolanaTransaction,
  useWallets as useSolanaWallets,
} from '@privy-io/react-auth/solana';
import { Transaction, VersionedTransaction } from '@solana/web3.js';

import { clearActivation } from '@/features/chain/activation';
import { runFullSignOut } from '@/features/wallet/signOut';

export interface PrivyWalletState {
  connected: boolean;
  isPrivyUser: boolean;
  userId: string | null;
  isReady: boolean;
  isPreparing: boolean;
  address: string | null;
  shortAddress: string | null;
  loginWithGoogle: () => Promise<void>;
  sendEmailOTP: (email: string) => Promise<void>;
  loginWithEmailOTP: (code: string, email?: string) => Promise<void>;
  disconnect: (disconnectMwa?: () => Promise<unknown>) => Promise<void>;
  waitForWallet: () => Promise<void>;
  signMessage: ((message: Uint8Array) => Promise<Uint8Array>) | null;
  signTransaction: (<T extends Transaction | VersionedTransaction>(transaction: T) => Promise<T>) | null;
  authMethod: 'email' | 'google' | 'wallet' | null;
  identityEmail: string | null;
  identityName: string | null;
}

type LinkedAccount = Record<string, unknown>;

/** The embedded Solana address Privy has on file for the user, or null. */
function findEmbeddedSolanaAddress(linkedAccounts: readonly LinkedAccount[]): string | null {
  const found = linkedAccounts.find(
    (a) =>
      a.type === 'wallet'
      && a.chainType === 'solana'
      && typeof a.walletClientType === 'string'
      && a.walletClientType.startsWith('privy')
      && typeof a.address === 'string',
  );
  return (found?.address as string | undefined) ?? null;
}

export function usePrivyWallet(): PrivyWalletState {
  const { user, ready, authenticated: privyAuthenticated, logout } = usePrivy();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { createWallet } = useCreateSolanaWallet();
  const { signMessage: signSolanaMessage } = useSignSolanaMessage();
  const { signTransaction: signSolanaTransaction } = useSignSolanaTransaction();
  const { initOAuth } = useLoginWithOAuth();
  const { sendCode, loginWithCode } = useLoginWithEmail();

  const authenticated = ready && privyAuthenticated && !!user;
  const linkedAccounts = useMemo(
    () => (user?.linkedAccounts ?? []) as unknown as LinkedAccount[],
    [user?.linkedAccounts],
  );
  // Existence on file, not usability. A phone-created wallet is on the user
  // already, so it is reused and never re-created here.
  const recordedSolanaAddress = useMemo(() => findEmbeddedSolanaAddress(linkedAccounts), [linkedAccounts]);
  // Only the embedded wallet counts; `useWallets()` can also list external ones.
  const wallet = useMemo(
    () => (recordedSolanaAddress ? solanaWallets.find((w) => w.address === recordedSolanaAddress) ?? null : null),
    [solanaWallets, recordedSolanaAddress],
  );
  const address = wallet?.address ?? null;
  const isPreparing = authenticated && !wallet;

  const creatingRef = useRef(false);
  const walletWaitersRef = useRef<{ resolve: () => void; reject: (err: Error) => void }[]>([]);

  useEffect(() => {
    if (!authenticated) {
      creatingRef.current = false;
      walletWaitersRef.current.splice(0).forEach(({ reject }) => {
        reject(new Error('Privy user is not authenticated'));
      });
    }
  }, [authenticated]);

  useEffect(() => {
    if (!address) return;
    walletWaitersRef.current.splice(0).forEach(({ resolve }) => resolve());
  }, [address]);

  /** Create the embedded Solana wallet on demand. Deduped via `creatingRef`. */
  const provisionSolanaWallet = useCallback(() => {
    if (!authenticated || recordedSolanaAddress || creatingRef.current) return;

    creatingRef.current = true;
    createWallet().catch((err: unknown) => {
      creatingRef.current = false;
      console.error('[PrivyWallet] Failed to create wallet:', err);
      walletWaitersRef.current.splice(0).forEach(({ reject }) => {
        reject(err instanceof Error ? err : new Error('Failed to create Privy wallet'));
      });
    });
  }, [authenticated, recordedSolanaAddress, createWallet]);

  const waitForEmbeddedWallet = useCallback(async () => {
    if (address) return;

    // Reaching here is an explicit Solana-connect intent: provisioning allowed.
    provisionSolanaWallet();

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        walletWaitersRef.current = walletWaitersRef.current.filter((waiter) => waiter.resolve !== resolve);
        reject(new Error('Privy wallet is still preparing. Please try again in a moment.'));
      }, 15000);

      walletWaitersRef.current.push({
        resolve: () => {
          clearTimeout(timeout);
          resolve();
        },
        reject: (err) => {
          clearTimeout(timeout);
          reject(err);
        },
      });
    });
  }, [address, provisionSolanaWallet]);

  // `waitForWallet()` can run the instant login resolves, before `authenticated`
  // has propagated; retry once it settles, but only while someone is waiting.
  useEffect(() => {
    if (walletWaitersRef.current.length === 0) return;
    provisionSolanaWallet();
  }, [provisionSolanaWallet]);

  const signMessage = wallet
    ? async (message: Uint8Array): Promise<Uint8Array> => {
        const { signature } = await signSolanaMessage({ message, wallet });
        return signature;
      }
    : null;

  // The web SDK signs raw bytes, so serialise out and rebuild the same kind of
  // transaction that came in. Signatures may be partial (other signers later).
  const signTransaction = wallet
    ? async <T extends Transaction | VersionedTransaction>(transaction: T): Promise<T> => {
        const bytes = new Uint8Array(
          transaction instanceof VersionedTransaction
            ? transaction.serialize()
            : (transaction as Transaction).serialize({ requireAllSignatures: false, verifySignatures: false }),
        );
        const { signedTransaction } = await signSolanaTransaction({ transaction: bytes, wallet });
        return (transaction instanceof VersionedTransaction
          ? VersionedTransaction.deserialize(signedTransaction)
          : Transaction.from(signedTransaction)) as T;
      }
    : null;

  const authMethod: 'email' | 'google' | 'wallet' | null = (() => {
    if (!user) return null;
    if (linkedAccounts.some((a) => a.type === 'google_oauth')) return 'google';
    if (linkedAccounts.some((a) => a.type === 'email')) return 'email';
    return 'wallet';
  })();

  const googleAccount = linkedAccounts.find((account) => account.type === 'google_oauth');
  const emailAccount = linkedAccounts.find((account) => account.type === 'email');
  const identityEmail = (() => {
    const value = googleAccount?.email ?? emailAccount?.address ?? emailAccount?.email;
    return typeof value === 'string' && value.includes('@') ? value : null;
  })();
  const identityName = (() => {
    const name = googleAccount?.name;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  })();

  return {
    connected: authenticated && !!wallet,
    isPrivyUser: authenticated,
    userId: authenticated ? user.id : null,
    isReady: ready,
    isPreparing,
    address,
    shortAddress: address ? `${address.slice(0, 4)}···${address.slice(-4)}` : null,
    loginWithGoogle: async () => {
      // Redirects the tab to Google and back; the page reloads on return.
      await initOAuth({ provider: 'google' });
    },
    sendEmailOTP: async (email: string) => {
      await sendCode({ email });
    },
    loginWithEmailOTP: async (code: string) => {
      // The web hook keeps the email from sendCode; it takes only the code.
      await loginWithCode({ code });
    },
    disconnect: async (disconnectMwa) => {
      await runFullSignOut({ disconnectMwa, clearActivation, logout });
    },
    waitForWallet: waitForEmbeddedWallet,
    signMessage,
    signTransaction,
    authMethod,
    identityEmail,
    identityName,
  };
}
