import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { createOddsFormatStore, formatOdds } from './oddsFormat';

export { formatOdds, type OddsFormat } from './oddsFormat';

const store = createOddsFormatStore(AsyncStorage);

export function useOddsFormat() {
  const format = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { format, setFormat: store.setFormat, formatOdds: (price: number | null) => formatOdds(price, format) };
}
