import { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { PricePoint } from '../polymarket.types';
import { fetchPriceHistory } from './reads';
import { withLivePoint } from './selection';

type History = { key: string; lines: PricePoint[][]; failed: boolean };

// A wallet prompt or a fresh quote can finish after the user moved on.
export function useActiveSelection(assetId: string | null) {
  const active = useRef<string | null>(null);
  useFocusEffect(useCallback(() => {
    active.current = assetId;
    return () => { active.current = null; };
  }, [assetId]));
  return active;
}

export function useSelectionHistory(
  ids: readonly string[], interval: '5m' | '1h' | '1d', prices: Record<string, number | null>,
  attempt = 0,
) {
  const tokens = ids.join(',');
  const key = interval + ':' + tokens + ':' + attempt;
  const [data, setData] = useState<History | null>(null);
  useFocusEffect(useCallback(() => {
    if (!tokens) return;
    let current = true;
    let failed = false;
    void Promise.all(tokens.split(',').map(async id => {
      try {
        return (await fetchPriceHistory(id, interval)).history;
      } catch {
        failed = true;
        return [];
      }
    })).then(lines => {
      if (current) setData({ key, lines, failed });
    });
    return () => { current = false; };
  }, [key, tokens, interval]));

  // The previous market's response cannot be paired with the new labels,
  // including the frame before React cleans up the previous effect.
  const lines = useMemo(() => {
    if (data?.key !== key) return [];
    const assets = tokens.split(',');
    const now = Math.floor(Date.now() / 1000);
    return data.lines.map((line, i) => withLivePoint(line, prices[assets[i]], now));
  }, [data, key, tokens, prices]);
  return { lines, loading: Boolean(tokens) && data?.key !== key, failed: data?.key === key && data.failed };
}
