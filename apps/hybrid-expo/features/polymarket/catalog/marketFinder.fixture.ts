import type { navigationFixture } from '../navigationSession.fixture';
import * as finder from './marketFinder';
import * as saved from './savedSearches';
import { searchScopes } from './universalSearch';
import * as calendar from './calendar';

export function finderFixture(f: ReturnType<typeof navigationFixture>, store = {
  getItem: async (_key: string): Promise<string | null> => null,
  setItem: async (_key: string, _value: string) => {},
}) {
  return {
    './CalendarResults': f.load('CalendarResults.tsx', {
      './catalog/calendar': { ...calendar, calendarPage: async () => ({ groups: [] }) },
      './catalog/marketFinder': finder,
      '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval() {} },
    }),
    './catalog/marketFinder': finder,
    './FinderControls': f.load('FinderControls.tsx', {
      '@react-native-async-storage/async-storage': store, './catalog/marketFinder': finder,
      './catalog/savedSearches': saved, './catalog/universalSearch': { searchScopes },
    }),
  };
}
