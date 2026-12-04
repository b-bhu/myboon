/**
 * Web usePrivyEvmWallet — Privy embedded Ethereum wallet via `@privy-io/react-auth`,
 * provisioned on demand. Mirrors usePrivyEvmWallet.native.ts: the provider is
 * configured with `createOnLogin: 'off'` (providers/PrivyProvider.web.tsx), so
 * signing in creates nothing and `createWallet()` runs only from `provision()`.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useCreateWallet, usePrivy, useWallets } from '@privy-io/react-auth';

export interface PrivyEvmWalletState {
  isPrivyUser: boolean;
  isProvisioned: boolean;
  needsRecovery: boolean;
  isProvisioning: boolean;
  address: string | null;
  provision: () => Promise<string>;
  request: (<T = unknown>(args: { method: string; params?: unknown[] }) => Promise<T>) | null;
}

async function waitFor(
  predicate: () => boolean,
  { timeoutMs = 5000, intervalMs = 50 } = {},
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return predicate();
}

function isPrivyClient(walletClientType: string | undefined): boolean {
  return !!walletClientType && walletClientType.startsWith('privy');
}

/** The embedded EVM wallet Privy has on file for the user, or null. */
function findEmbeddedEvmAddress(
  linkedAccounts: readonly unknown[] | undefined,
): string | null {
  const found = (linkedAccounts ?? []).find((account) => {
    const a = account as { type?: string; chainType?: string; walletClientType?: string; address?: unknown };
    return a.type === 'wallet'
      && a.chainType === 'ethereum'
      && isPrivyClient(a.walletClientType)
      && typeof a.address === 'string';
  });
  return (found as { address?: string } | undefined)?.address ?? null;
}

export function usePrivyEvmWallet(): PrivyEvmWalletState {
  const { user, ready, authenticated: privyAuthenticated } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const [isProvisioning, setIsProvisioning] = useState(false);
  // Dedupe concurrent provision() calls so two features activating EVM in the
  // same tick cannot race two createWallet() calls.
  const inflightRef = useRef<Promise<string> | null>(null);

  const authenticated = ready && privyAuthenticated && !!user;
  const recordedEvmAddress = useMemo(
    () => findEmbeddedEvmAddress(user?.linkedAccounts),
    [user?.linkedAccounts],
  );
  // Only the embedded wallet counts. `useWallets()` also lists any external
  // wallet the user connected, which must never be treated as the EVM account.
  const wallet = useMemo(
    () =>
      wallets.find(
        (w) => w.type === 'ethereum'
          && isPrivyClient(w.walletClientType)
          && (!recordedEvmAddress || w.address.toLowerCase() === recordedEvmAddress.toLowerCase()),
      ) ?? null,
    [wallets, recordedEvmAddress],
  );
  const address = wallet?.address ?? null;
  const needsRecovery = walletsReady && !wallet && !!recordedEvmAddress;

  // Same live-read pattern as native: provision() is often called in the same
  // tick login resolves, from a render that has not seen the new state yet.
  const authenticatedRef = useRef(authenticated);
  authenticatedRef.current = authenticated;
  const createWalletRef = useRef(createWallet);
  createWalletRef.current = createWallet;
  const addressRef = useRef(address);
  addressRef.current = address;
  const recordedEvmAddressRef = useRef(recordedEvmAddress);
  recordedEvmAddressRef.current = recordedEvmAddress;

  const provision = useCallback(async (): Promise<string> => {
    if (addressRef.current) return addressRef.current;
    if (!authenticatedRef.current) {
      const settled = await waitFor(() => authenticatedRef.current);
      if (!settled) {
        throw new Error('Log in before activating an EVM wallet.');
      }
    }

    // A wallet Privy already has on file is reused, never re-created: wait for
    // the hook to surface it before concluding anything.
    if (!addressRef.current && recordedEvmAddressRef.current) {
      await waitFor(() => !!addressRef.current);
    }
    if (addressRef.current) return addressRef.current;
    if (recordedEvmAddressRef.current) {
      throw new Error(
        'This account has a wallet that cannot be used on this device. Reconnect to restore it.',
      );
    }
    if (inflightRef.current) return inflightRef.current;

    const pending = (async () => {
      setIsProvisioning(true);
      try {
        const created = await createWalletRef.current();
        if (!created?.address) {
          throw new Error('EVM wallet creation did not return an address.');
        }
        return created.address;
      } finally {
        setIsProvisioning(false);
        inflightRef.current = null;
      }
    })();

    inflightRef.current = pending;
    return pending;
  }, []);

  const request = useMemo(() => {
    if (!wallet) return null;
    return async <T = unknown>(args: { method: string; params?: unknown[] }): Promise<T> => {
      const provider = await wallet.getEthereumProvider();
      return (await provider.request({
        method: args.method,
        params: args.params ?? [],
      })) as T;
    };
  }, [wallet]);

  return {
    isPrivyUser: authenticated,
    isProvisioned: !!wallet,
    needsRecovery,
    isProvisioning,
    address,
    provision,
    request,
  };
}
