/** Mobile-owned Polymarket SecureClient lifecycle for the active Privy EOA. */

import {
  createContext,
  createElement,
  createRef,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import type { SecureClient } from '@polymarket/client';
import { useChainSigner } from '@/features/chain/useChainSigner';
import { logChainState } from '@/features/chain/chain.debug';
import { POLYMARKET_REQUIREMENT, type Signer } from '@/features/chain/chain.contract';
import { getActivePolymarketClient, retainPolymarketClientLifecycle } from '@/features/polymarket/polymarket.client';
import { PolymarketSession, type RestoreView } from './polymarketRestore';

const E2E_POLYGON_ADDRESS = process.env.EXPO_PUBLIC_PREDICT_E2E_POLYGON_ADDRESS
  ?? '0xe2e0000000000000000000000000000000000001';
const E2E_DEPOSIT_WALLET_ADDRESS = process.env.EXPO_PUBLIC_PREDICT_E2E_DEPOSIT_WALLET_ADDRESS
  ?? '0xe2e0000000000000000000000000000000000002';

export type PolymarketWalletMode = 'deposit_wallet';

export interface PolymarketWallet {
  polygonAddress: string | null;
  safeAddress: null;
  depositWalletAddress: string | null;
  walletMode: PolymarketWalletMode | null;
  tradingAddress: string | null;
  client: SecureClient | null;
  isReady: boolean;
  isLoading: boolean;
  /** Unified SDK credentials are refreshed locally; there is no VPS session to expire. */
  sessionExpired: false;
  enable: () => Promise<void>;
  disable: () => Promise<void>;
  canSignLocally: boolean;
  signer: Signer | null;
  signerStatus: ReturnType<typeof useChainSigner>['status'];
  connectSigner: () => Promise<void>;
}

const PolymarketWalletContext = createContext<PolymarketWallet | null>(null);

function usePolymarketWalletController(): PolymarketWallet {
  const { signer: resolved, privyOwner, status: signerStatus, connect: connectSigner } = useChainSigner(POLYMARKET_REQUIREMENT);
  const signer = privyOwner ? resolved : null;
  const evmAddress = signer?.descriptor.address ?? null;
  // Bind actions on the first commit with a signer. Setup can resume from a
  // child's effect before the provider's loading update has rendered.
  const address = evmAddress?.toLowerCase();
  const binding = useMemo(() => ({
    owner: privyOwner, address, session: createRef<PolymarketSession>(),
  }), [address, privyOwner]);
  const current = useRef<PolymarketSession | null>(null);
  const [view, setView] = useState<RestoreView | null>(null);
  const foreground = useRef(AppState.currentState === 'active');
  const latest = useRef<Signer | null>(null);

  useLayoutEffect(() => {
    const release = retainPolymarketClientLifecycle();
    foreground.current = AppState.currentState === 'active';
    const subscription = AppState.addEventListener('change', (state) => {
      foreground.current = state === 'active';
      current.current?.update(latest.current, foreground.current);
    });
    return () => {
      subscription.remove();
      current.current?.dispose();
      current.current = null;
      release();
    };
  }, []);

  useLayoutEffect(() => {
    const preparing = privyOwner === undefined || (privyOwner && signerStatus === 'preparing');
    latest.current = signer;
    const previous = current.current;
    if (previous && preparing && (!privyOwner || previous.owner === privyOwner)) {
      previous.update(null, foreground.current);
      return;
    }
    if (!previous?.matches(binding.owner, binding.address)) {
      previous?.dispose();
      current.current = signer && privyOwner ? new PolymarketSession(privyOwner, signer, setView) : null;
      if (!current.current) setView(null);
    }
    binding.session.current = current.current;
    current.current?.update(signer, foreground.current);
  }, [binding, privyOwner, signer, signerStatus]);

  // Don't expose the previous account during the render before effects run.
  const session = view?.session.matches(privyOwner, address) ? view.session : null;
  // A pending React update may still reference a client whose SDK getters
  // have been invalidated by disconnect. Never dereference a detached client.
  const client = session && view?.client === getActivePolymarketClient(evmAddress) ? view.client : null;
  const polygonAddress = client ? evmAddress : null;
  const depositWalletAddress = client?.account.wallet ?? null;
  const walletMode = client ? 'deposit_wallet' : null;
  const isReady = !!client && !!polygonAddress && !!depositWalletAddress;
  const isLoading = session ? !!view?.loading : !view && AppState.currentState === 'active'
    && (privyOwner === undefined || !!privyOwner && (signerStatus === 'preparing' || !!signer));
  const enable = useCallback(async () => {
    if (!binding.session.current) throw new Error('Connect your wallet first');
    // In the preview, establishing a session cannot approve allowances.
    // Exact grants have their own explicit, guarded confirmation.
    await binding.session.current.enable(process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW === '1');
  }, [binding]);
  const disable = useCallback(async () => {
    if (!binding.session.current) throw new Error('Polymarket is not active, so its API key could not be revoked.');
    await binding.session.current.disable();
  }, [binding]);
  logChainState('polymarket.account', {
    signerStatus,
    signerAddress: evmAddress,
    polygonAddress,
    depositWalletAddress,
    walletMode,
    isReady,
    isLoading,
  });

  if (process.env.EXPO_PUBLIC_PREDICT_E2E === '1') {
    const runtime = globalThis as typeof globalThis & {
      __PREDICT_E2E_POLYGON_ADDRESS?: string;
      __PREDICT_E2E_DEPOSIT_WALLET_ADDRESS?: string;
    };
    const eoa = runtime.__PREDICT_E2E_POLYGON_ADDRESS ?? E2E_POLYGON_ADDRESS;
    const wallet = runtime.__PREDICT_E2E_DEPOSIT_WALLET_ADDRESS ?? E2E_DEPOSIT_WALLET_ADDRESS;
    return {
      polygonAddress: eoa,
      safeAddress: null,
      depositWalletAddress: wallet,
      walletMode: 'deposit_wallet',
      tradingAddress: wallet,
      client: null,
      isReady: true,
      isLoading: false,
      sessionExpired: false,
      enable: async () => {},
      disable: async () => {},
      canSignLocally: true,
      signer: null,
      signerStatus: 'ready',
      connectSigner: async () => {},
    };
  }

  return {
    polygonAddress,
    safeAddress: null,
    depositWalletAddress,
    walletMode,
    tradingAddress: depositWalletAddress,
    client,
    isReady,
    isLoading,
    sessionExpired: false,
    enable,
    disable,
    canSignLocally: !!signer,
    signer,
    signerStatus,
    connectSigner,
  };
}

export function PolymarketWalletProvider({ children }: { children: ReactNode }) {
  const wallet = usePolymarketWalletController();
  return createElement(PolymarketWalletContext.Provider, { value: wallet }, children);
}

export function usePolymarketWallet(): PolymarketWallet {
  const wallet = useContext(PolymarketWalletContext);
  if (!wallet) throw new Error('usePolymarketWallet must be used within PolymarketWalletProvider');
  return wallet;
}
