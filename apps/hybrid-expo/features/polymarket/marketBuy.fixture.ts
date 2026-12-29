import type { navigationFixture } from './navigationSession.fixture';
import React from 'react';
import type { ContractRules } from './catalog/marketRules';
import * as access from './accessReturn';
import * as math from './components/orderComposerMath';
import * as pricing from './orderbookQuote';

/** Exercise access inside live detail hosts. Network, credentials and all
 * financial entry points are absent. A mounted confirmation is inert. */
export function setupDraft(f: ReturnType<typeof navigationFixture>, host: string, rules: ContractRules, clock = {}) {
  const state = { user: null as string | null, wallet: null as string | null, funds: 1, reads: 0, setup: 0 };
  const client = {};
  const api = f.load('AccessDraftSheet.tsx', {
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({
      signer: f.wallet && { descriptor: { address: f.wallet } }, tradingAddress: state.wallet, isLoading: false,
      client: state.wallet ? client : null, isReady: !!state.wallet, canSignLocally: !!f.wallet,
      connectSigner: async () => { f.wallet = '0x' + '1'.repeat(40); },
      enable: async () => { state.setup++; state.wallet = '0x' + 'a'.repeat(40); },
    }) },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => ({ isReady: true, userId: state.user }) },
    '@/hooks/useFocusedAppStateInterval': {
      useFocusedAppStateInterval(callback: (current: () => boolean) => void, _delay: number,
        options: { enabled: boolean; resetKey: object }) {
        const focused = f.screenFocused;
        const latest = React.useRef(callback);
        latest.current = callback;
        React.useEffect(() => {
          if (!options.enabled || !focused) return;
          let current = true;
          latest.current(() => current);
          return () => { current = false; };
        }, [options.enabled, options.resetKey, focused]);
      },
    },
    '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: 'Connection' },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet() {
      const [visible, show] = React.useState(false);
      return { visible, chain: 'evm', open: () => show(true), close: () => show(false) };
    } },
    './components/OrderComposerSheet': { OrderComposerSheet: host },
    './fundingReturn': { beginFunding: () => ({ cancel() {}, credited: () => true }) },
    './TradingConfirmation': { operationsEnabled: () => true, SetupConfirmation: 'Setup', BuyConfirmation: 'Buy' },
    './components/orderComposerMath': math, './accessReturn': access,
    './accessReads': { readDraft: async (target: unknown) => {
      state.reads++;
      return { target, rules, cutoff: rules.cutoff, access: { venue: 'open', approved: true, availableCash: state.funds } };
    } },
    './polymarket.errors': {}, './orderbookQuote': pricing,
    './usePolymarketMarketStream': { usePolymarketMarketStream: (_: string[], { enabled }: { enabled: boolean }) => {
      if (enabled) throw Error('Cannot use two books');
      return { books: {}, status: 'idle', closed: [] };
    } },
  }, clock);
  return { state, api };
}

/** Exercise the real shared draft in the mounted sports/fast host. Guests
 * may inspect the cap and the book, never sign in or provision from here. */
export function inertDraft(f: ReturnType<typeof navigationFixture>, host: string, clock = {}) {
  const forbidden = () => { throw Error('Unexpected account access'); };
  return f.load('AccessDraftSheet.tsx', {
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ isLoading: false }) },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => ({ isReady: true, userId: null }) },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
    '@/features/wallet/components/ConnectionSheet': { ConnectionSheet: () => null },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({ visible: false, open: forbidden }) },
    './components/OrderComposerSheet': { OrderComposerSheet: host },
    './components/orderComposerMath': math, './accessReturn': access,
    './accessReads': { readDraft: forbidden }, './polymarket.errors': {},
    './orderbookQuote': pricing,
    './usePolymarketMarketStream': { usePolymarketMarketStream: (_: string[], { enabled }: { enabled: boolean }) => {
      if (enabled) forbidden();
      return { books: {}, status: 'idle', closed: [] };
    } },
  }, clock);
}
