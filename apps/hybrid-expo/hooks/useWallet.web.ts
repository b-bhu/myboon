import { useCallback, useEffect, useRef } from 'react';
import { useWallet as useSolanaWallet, useConnection } from '@solana/wallet-adapter-react';
import type { WalletName } from '@solana/wallet-adapter-base';
import type { Transaction, VersionedTransaction } from '@solana/web3.js';
import { CONNECT_COPY } from '@/features/wallet/components/connect.flow';
import { usePrivyWallet } from '@/hooks/usePrivyWallet';
import { pickWalletSession, type WalletSource } from '@/hooks/walletSession';

export type { WalletSource };

export function useWallet() {
  const privy = usePrivyWallet();
  const {
    publicKey,
    connected,
    wallet,
    wallets,
    connect,
    disconnect,
    select,
    signMessage,
    signTransaction,
    sendTransaction,
  } = useSolanaWallet();

  const { connection } = useConnection();

  // Track whether we initiated a connect so we can finish it after select settles
  const connectingRef = useRef(false);
  // The caller awaiting a fresh wallet-adapter connect (web SIWS, #1073):
  // settled with the extension's address once the selected adapter reports
  // one, or rejected when that wallet is cleared again (a failed connect).
  const connectWaiterRef = useRef<{
    name: string;
    seen: boolean;
    resolve: (address: string | null) => void;
    reject: (error: Error) => void;
  } | null>(null);

  // Once a wallet is selected (state updated), fire connect()
  useEffect(() => {
    if (connectingRef.current && wallet && !connected) {
      connectingRef.current = false;
      connect().catch(() => {});
    }
  }, [wallet, connected, connect]);

  // Settle the awaited connect off live wallet state. The provider attaches
  // the newly selected wallet itself (autoConnect), so the adapter's own
  // publicKey — not context state timing — is the completion signal.
  useEffect(() => {
    const pending = connectWaiterRef.current;
    if (!pending) return;
    if (wallet && wallet.adapter.name === pending.name) {
      pending.seen = true;
      const address = wallet.adapter.publicKey?.toBase58() ?? null;
      if (address) {
        connectWaiterRef.current = null;
        pending.resolve(address);
      }
      return;
    }
    if (!wallet && pending.seen) {
      connectWaiterRef.current = null;
      pending.reject(new Error('Could not connect that wallet.'));
    }
  }, [wallet, connected, publicKey]);

  // Drop a dangling waiter when this instance goes away.
  useEffect(() => () => {
    connectWaiterRef.current = null;
  }, []);

  const handleConnect = useCallback(async (walletName?: WalletName | string): Promise<string | null> => {
    // With no wallet named, prefer an installed Solflare over whatever extension
    // the browser happens to report first (often Backpack), then fall back to
    // the first installed wallet, then the first wallet listed at all.
    // The picker itself is unchanged (#1073); only the completion changed —
    // the returned address is what SIWS signs the Privy session with.
    const installed = wallets.filter(({ readyState }) => readyState === 'Installed');
    const targetName = walletName
      ?? installed.find(({ adapter }) => adapter.name.toLowerCase().includes('solflare'))?.adapter.name
      ?? installed[0]?.adapter.name
      ?? wallets[0]?.adapter.name;
    // #1079: with no Solana extension on the machine (nothing listed, or
    // nothing installed or loadable) the sheet must say so plainly — the
    // adapter would otherwise hang on a not-detected selection or throw its
    // raw error. The installer-facing copy lives in CONNECT_COPY once.
    const installable = wallets.some(({ readyState }) => readyState === 'Installed' || readyState === 'Loadable');
    if (!targetName || !installable) {
      throw new Error(CONNECT_COPY.externalInstall);
    }

    connectingRef.current = true;

    if (wallet?.adapter.name === targetName) {
      connectingRef.current = false;
      await connect();
      return wallet.adapter.publicKey?.toBase58() ?? null;
    }

    // A fresh selection: resolve when the selected adapter reports its
    // address (the wallet-attach effect above), so the caller gets the
    // connected extension rather than a void.
    return await new Promise<string | null>((resolve, reject) => {
      connectWaiterRef.current = {
        name: targetName,
        seen: false,
        resolve: (address) => {
          connectingRef.current = false;
          resolve(address);
        },
        reject: (error) => {
          connectingRef.current = false;
          reject(error);
        },
      };
      select(targetName as WalletName);
    });
  }, [wallets, wallet, connect, select]);

  const handleDisconnect = useCallback(async () => {
    connectingRef.current = false;
    await disconnect();
    select(null);
  }, [disconnect, select]);

  // Wrap sendTransaction so callers don't need to pass connection
  const handleSignAndSendTransaction = useCallback(
    async (tx: Transaction | VersionedTransaction): Promise<string> => {
      return sendTransaction(tx, connection);
    },
    [sendTransaction, connection],
  );

  const addressStr = publicKey?.toBase58() ?? null;

  // Only wallets the user can actually connect to right now. The adapter also
  // reports `NotDetected` (extension not installed) and `Unsupported` (wrong
  // platform); listing those gives the user options that fail on tap.
  // `Loadable` is included — it means available without prior installation.
  const walletOptions = wallets
    .filter(({ readyState }) => readyState === 'Installed' || readyState === 'Loadable')
    .map(({ adapter, readyState }) => ({
      name: adapter.name,
      icon: adapter.icon,
      readyState,
    }));

  if (process.env.EXPO_PUBLIC_PREDICT_E2E === '1') {
    const runtimeAddress = (globalThis as typeof globalThis & {
      __PREDICT_E2E_SOLANA_ADDRESS?: string;
    }).__PREDICT_E2E_SOLANA_ADDRESS;
    const fakeAddress = runtimeAddress
      ?? process.env.EXPO_PUBLIC_PREDICT_E2E_SOLANA_ADDRESS
      ?? 'E2ePredict111111111111111111111111111111111';
    return {
      connected: true,
      address: fakeAddress,
      shortAddress: 'E2eP···1111',
      connect: async () => {},
      connectExternal: async () => {},
      disconnect: async () => {},
      signMessage: async () => new Uint8Array(64).fill(1),
      signTransaction: signTransaction ?? (async () => { throw new Error('signTransaction not supported in E2E'); }),
      signAndSendTransaction: async () => 'e2e-signature',
      connection,
      walletOptions: [],
      source: 'mwa' as const,
      walletName: null as string | null,
      hasMwaAccount: false,
      disconnectMwa: undefined,
      sessionKey: `mwa:${fakeAddress}`,
    };
  }

  // Same pick as native (hooks/walletSession.ts): a Privy user's embedded
  // wallet wins unless an external wallet-adapter wallet is connected. With no
  // Privy login this always falls through to the wallet-adapter path below.
  const session = pickWalletSession({
    mwaAccountCleared: false,
    mwaAddress: addressStr,
    privyIsPrivyUser: privy.isPrivyUser,
    privyIsPreparing: privy.isPreparing,
    privyWalletLogin: privy.authMethod === 'wallet',
    privyConnected: privy.connected,
    privyAddress: privy.address,
  });

  if (session.source === 'privy') {
    return {
      connected: privy.connected,
      address: session.address,
      shortAddress: privy.connected ? privy.shortAddress : null,
      // Explicit Solana activation for someone already signed into Privy:
      // creates the embedded wallet. External wallets use `connectExternal`.
      connect: async (_walletName?: string) => {
        if (privy.connected) return;
        await privy.waitForWallet();
      },
      connectExternal: handleConnect,
      disconnect: privy.disconnect,
      signMessage: privy.connected ? privy.signMessage : null,
      signTransaction: privy.connected ? privy.signTransaction : null,
      signAndSendTransaction: null,
      connection,
      // Kept (native passes []): web has no MWA sheet, so the adapter options
      // are how a Privy user still reaches Phantom via `connectExternal`.
      walletOptions,
      source: 'privy' as WalletSource,
      walletName: null as string | null,
      hasMwaAccount: !!addressStr,
      disconnectMwa: handleDisconnect,
      isPreparing: privy.isPreparing,
      sessionKey: privy.connected && privy.address ? `privy:${privy.address}` : 'privy:disconnected',
    };
  }

  return {
    connected,
    address: addressStr,
    shortAddress: addressStr
      ? `${addressStr.slice(0, 4)}···${addressStr.slice(-4)}`
      : null,
    connect: handleConnect,
    // Same selector as `connect` on web (no Privy branch). Named so the sheet's
    // already-have path cannot be pointed at a Privy-creating `connect`.
    connectExternal: handleConnect,
    disconnect: handleDisconnect,
    signMessage: signMessage ?? (async () => { throw new Error('signMessage not supported'); }),
    signTransaction: signTransaction ?? (async () => { throw new Error('signTransaction not supported'); }),
    signAndSendTransaction: handleSignAndSendTransaction,
    connection,
    walletOptions,
    source: 'mwa' as const,
    // The wallet-adapter wallet the user picked, e.g. "Solflare".
    walletName: (wallet?.adapter.name ?? null) as string | null,
    hasMwaAccount: false,
    disconnectMwa: undefined,
    sessionKey: addressStr ? `mwa:${addressStr}` : 'mwa:disconnected',
  };
}
