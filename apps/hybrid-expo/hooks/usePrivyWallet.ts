/**
 * usePrivyWallet — Adapter hook that wraps Privy's embedded Solana wallet
 * to expose the same interface as useWallet (MWA).
 *
 * Email or Google auth → Privy creates embedded Solana wallet → this hook
 * exposes { connected, address, signMessage } so usePolymarketWallet
 * works identically for both Privy and MWA users.
 */

import { useCallback, useRef } from 'react';
import {
  usePrivy,
  useEmbeddedSolanaWallet,
  useRecoverEmbeddedWallet,
  useLoginWithEmail,
  useLoginWithOAuth,
  isConnected,
} from '@privy-io/expo';
import type { Transaction, VersionedTransaction } from '@solana/web3.js';

import { ensureSolana, type SolanaSetup } from './embeddedSetup';
import { clearActivation } from '@/features/chain/activation';
import { disconnectAlerts } from '@/features/feed/components/feed-notifications';
import { runFullSignOut } from '@/features/wallet/signOut';

export interface PrivyWalletState {
  /** Whether the user is authenticated via Privy AND has an embedded wallet */
  connected: boolean;
  /** Whether the user is authenticated via Privy (may not have wallet yet) */
  isPrivyUser: boolean;
  userId: string | null;
  linkedSolanaAddresses: readonly string[];
  /** Privy has finished restoring the session. False until then — do not guess. */
  isReady: boolean;
  /** Whether Privy auth is complete but the embedded wallet is still hydrating/creating */
  isPreparing: boolean;
  needsRecovery: boolean;
  /** Solana address from embedded wallet */
  address: string | null;
  /** Shortened address for display */
  shortAddress: string | null;
  /** Google OAuth. Leaves the app for a browser and returns via deep link. */
  loginWithGoogle: () => Promise<void>;
  /** Send email OTP code */
  sendEmailOTP: (email: string) => Promise<void>;
  /**
   * Login with the email OTP. Pass the same address `sendEmailOTP` used.
   * Privy's Expo hook recommends it on `loginWithCode`.
   */
  loginWithEmailOTP: (code: string, email?: string) => Promise<void>;
  /** Log out of Privy */
  disconnect: (disconnectMwa?: () => Promise<unknown>) => Promise<void>;
  /** Wait until the embedded Solana wallet is hydrated after auth */
  waitForWallet: () => Promise<void>;
  /** Sign a message with the embedded Solana wallet */
  signMessage: ((message: Uint8Array) => Promise<Uint8Array>) | null;
  /** Sign a Solana transaction without broadcasting it. */
  signTransaction: (<T extends Transaction | VersionedTransaction>(transaction: T) => Promise<T>) | null;
  /** Auth method the user used (email, google, wallet, or null) */
  authMethod: 'email' | 'google' | 'wallet' | null;
  /** Login identity fields from Privy. Display-only; never used for wallet authority. */
  identityEmail: string | null;
  identityName: string | null;
}

export function usePrivyWallet(): PrivyWalletState {
  const { user, isReady, logout, getAccessToken } = usePrivy();
  const solanaWallet = useEmbeddedSolanaWallet();
  const { recover } = useRecoverEmbeddedWallet();
  const { login: loginWithOAuth } = useLoginWithOAuth();
  const { sendCode: sendEmailCode, loginWithCode: loginWithEmailCode } = useLoginWithEmail();

  const authenticated = isReady && !!user;
  const walletConnected = isConnected(solanaWallet);
  const linkedAccounts = (user?.linked_accounts ?? []) as unknown as Record<string, unknown>[];
  const embedded = linkedAccounts.filter((account) => account.type === 'wallet'
    && account.chain_type === 'solana'
    && (account.connector_type === 'embedded' || String(account.wallet_client_type).startsWith('privy')));
  const wallet = authenticated && walletConnected
    ? solanaWallet.wallets?.find((item) => embedded.some((account) => account.address === item.address)) ?? null
    : null;
  const address = wallet?.address ?? null;
  const isPreparing = authenticated && !wallet;
  const setup: SolanaSetup = {
    owner: authenticated ? user.id : null,
    eligible: linkedAccounts.some((account) => account.type === 'email' || account.type === 'google_oauth'),
    address,
    recorded: embedded.length > 0,
    status: solanaWallet.status,
    create: solanaWallet.create,
    recover: () => recover({ recoveryMethod: 'privy' }),
    reconnect: solanaWallet.getProvider,
  };
  const latest = useRef(setup);
  latest.current = setup;
  const waitForEmbeddedWallet = useCallback(() => ensureSolana(() => latest.current), []);

  const signMessage = wallet
    ? async (message: Uint8Array): Promise<Uint8Array> => {
        const provider = await wallet.getProvider();
        const { signature } = await provider.request({
          method: 'signMessage',
          params: { message: Buffer.from(message).toString('base64') },
        });
        return new Uint8Array(Buffer.from(signature, 'base64'));
      }
    : null;

  const signTransaction = wallet
    ? async <T extends Transaction | VersionedTransaction>(transaction: T): Promise<T> => {
        const provider = await wallet.getProvider();
        const result = await provider.request({
          method: 'signTransaction',
          params: { transaction },
        });
        return result.signedTransaction;
      }
    : null;

  // Determine auth method from linked accounts. Privy records a Google login as
  // a `google_oauth` account; older passkey accounts, if any survive, fall
  // through to 'wallet' since passkey is no longer an offered method.
  const authMethod: 'email' | 'google' | 'wallet' | null = (() => {
    if (!user) return null;
    const linked = user.linked_accounts ?? [];
    if (linked.some((a: { type: string }) => a.type === 'google_oauth')) return 'google';
    if (linked.some((a: { type: string }) => a.type === 'email')) return 'email';
    return 'wallet';
  })();

  const googleAccount = linkedAccounts.find((account) => account.type === 'google_oauth');
  const emailAccount = linkedAccounts.find((account) => account.type === 'email');
  const identityEmail = (() => {
    const value = googleAccount?.email ?? emailAccount?.address ?? emailAccount?.email;
    return typeof value === 'string' && value.includes('@') ? value : null;
  })();
  const identityName = (() => {
    const direct = googleAccount?.name;
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const first = typeof googleAccount?.first_name === 'string' ? googleAccount.first_name.trim() : '';
    const last = typeof googleAccount?.last_name === 'string' ? googleAccount.last_name.trim() : '';
    return `${first} ${last}`.trim() || null;
  })();

  return {
    connected: authenticated && !!wallet,
    isPrivyUser: authenticated,
    userId: authenticated ? user.id : null,
    linkedSolanaAddresses: linkedAccounts.flatMap((account) =>
      account.type === 'wallet' && account.chain_type === 'solana' && typeof account.address === 'string'
        ? [account.address] : []),
    isReady,
    isPreparing,
    needsRecovery: solanaWallet.status === 'needs-recovery',
    address,
    shortAddress: address ? `${address.slice(0, 4)}···${address.slice(-4)}` : null,
    loginWithGoogle: async () => {
      // Privy creates the account when the Google identity is new, so there is
      // no separate signup call the way passkey needed one.
      await loginWithOAuth({ provider: 'google' });
    },
    sendEmailOTP: async (email: string) => {
      // Resend is the same call: sendCode({ email }) again. Expo resolves
      // `{ success: boolean }` and rejects on a rate limit.
      const sent = await sendEmailCode({ email });
      if (sent?.success === false) {
        throw new Error('Could not send the code.');
      }
    },
    loginWithEmailOTP: async (code: string, email?: string) => {
      await loginWithEmailCode(email ? { code, email } : { code });
    },
    disconnect: async (disconnectMwa) => {
      // Logout is one of the two explicit session boundaries (the other is
      // disconnecting a wallet). Everything else — backgrounding, process death,
      // app restart — leaves activation intact.
      if (user) await disconnectAlerts(user.id, getAccessToken);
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
