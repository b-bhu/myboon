import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState } from 'react-native';
import { emptyMarketState, watchMarket, type MarketState } from './catalog/stream';

const idle = emptyMarketState();

/** Tie one public subscription to the focused screen and the exact selected assets. */
export function usePolymarketMarketStream(
  assetIds: readonly string[],
  { books = true, enabled = true, conditionId, refreshKey }: {
    books?: boolean; enabled?: boolean; conditionId?: string; refreshKey?: number;
  } = {},
): MarketState {
  const ids = enabled ? [...new Set(assetIds.filter(Boolean))].sort().join(',') : '';
  // A resolved contract stays resolved across focus and tab changes. Only
  // report it to consumers currently watching that exact asset.
  const resolved = useRef(new Set<string>());
  const [current, setCurrent] = useState<{
    ids: string; books: boolean; state: MarketState; conditionId?: string; refreshKey?: number;
  }>();

  useFocusEffect(useCallback(() => {
    if (!ids) return;
    let stop: (() => void) | undefined;
    function sync(status: string) {
      if (status === 'active') {
        const active = ids.split(',').filter(id => !resolved.current.has(id));
        if (!active.length) return;
        stop ??= watchMarket(active, state => {
          for (const id of state.closed) resolved.current.add(id);
          setCurrent({ ids, books, state, conditionId, refreshKey });
        }, { books, conditionId });
      } else {
        stop?.();
        stop = undefined;
        setCurrent(undefined);
      }
    }
    const subscription = AppState.addEventListener('change', sync);
    sync(AppState.currentState);
    return () => {
      subscription.remove();
      stop?.();
      setCurrent(undefined);
    };
  }, [ids, books, conditionId, refreshKey]));

  // Effects clean up after render. Never leak the previous selection for one frame.
  const state = current?.ids === ids && current.books === books && current.conditionId === conditionId &&
    current.refreshKey === refreshKey ? current.state : idle;
  const closed = ids.split(',').filter(id => resolved.current.has(id));
  return closed.length ? { ...state, closed } : state;
}
