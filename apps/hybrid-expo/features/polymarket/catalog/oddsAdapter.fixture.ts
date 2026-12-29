import type { navigationFixture } from '../navigationSession.fixture';
import * as adapter from './oddsAdapter';
import type { fetchOddsHistory } from './reads';
import { emptyMarketState } from './stream';

export function mountedOdds(
  fixture: ReturnType<typeof navigationFixture>,
  read: typeof fetchOddsHistory = async (_, { through, bucketMs }) => [
    { timeMs: through - bucketMs, value: 0.4 }, { timeMs: through, value: 0.5 },
  ],
  clock: Record<string, unknown> = {},
) {
  const handlers = new Set<(status: string) => void>();
  const AppState = {
    currentState: 'active',
    addEventListener(_: string, listener: (status: string) => void) {
      handlers.add(listener);
      return { remove: () => { handlers.delete(listener); } };
    },
  };
  const hooks = fixture.load('catalog/selectionHistory.ts', {
    'react-native': { AppState },
    './oddsAdapter': adapter,
    './selection': {},
    './reads': { fetchOddsHistory: read },
  }, clock);
  const load = (multi: unknown) => fixture.load('components/OddsHistory.tsx', {
    '@/features/charts': { MarketChart: 'OddsChart' },
    '../catalog/oddsAdapter': adapter,
    '../catalog/selectionHistory': hooks,
    '../usePolymarketMarketStream': { usePolymarketMarketStream: () => ({ ...emptyMarketState(), status: 'live' }) },
    './MultiLineChart': { MultiLineChart: multi },
  }, clock);
  return {
    component: load('Comparison'),
    load,
    handlers,
    change(status: string) {
      AppState.currentState = status;
      for (const handler of [...handlers]) handler(status);
    },
  };
}
