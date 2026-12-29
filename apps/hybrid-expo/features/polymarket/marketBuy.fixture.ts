import type { navigationFixture } from './navigationSession.fixture';
import * as access from './accessReturn';
import * as math from './components/orderComposerMath';
import * as pricing from './orderbookQuote';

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
