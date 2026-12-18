import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

type Bounds = Pick<WalletMeteoraPosition, 'lowerBinId' | 'upperBinId' | 'activeBinId' | 'activePrice'>;

export const edgeText = {
  lower: 'Near the lower edge of your range.',
  upper: 'Near the upper edge of your range.',
  overlap: 'Near both edges of this narrow range.',
  below: 'Already below your range.',
  above: 'Already above your range.',
  inside: 'Inside your range, away from the edges.',
  unavailable: 'Range status unavailable.',
};

type Edge = keyof typeof edgeText;
export function positionEdge(bounds: Bounds, stale: boolean, simulation: boolean): Edge {
  const { lowerBinId: low, upperBinId: high, activeBinId: bin, activePrice: price } = bounds;
  if (stale || simulation || price == null || !Number.isFinite(price) || price <= 0
    || bin == null || ![bin, low, high].every(Number.isSafeInteger) || high < low) return 'unavailable';
  if (bin < low) return 'below';
  if (bin > high) return 'above';
  const width = Math.ceil((high - low + 1) / 10);
  const lower = bin - low < width;
  const upper = high - bin < width;
  return lower && upper ? 'overlap' : lower ? 'lower' : upper ? 'upper' : 'inside';
}

// Stale and simulated snapshots cannot clear the previous real edge. A fresh
// interior reading re-arms an announcement on a subsequent approach.
export function edgeAnnouncements() {
  let last: Edge | null = null;
  return (edge: Edge, enabled: boolean) => {
    if (!enabled || edge === 'inside') last = null;
    if (!enabled || edge === 'inside' || edge === 'unavailable' || edge === last) return null;
    last = edge;
    return edgeText[edge];
  };
}

type Identity = { wallet: string; pool: string; address: string };
export function edgeKey({ wallet, pool, address }: Identity) {
  return ['meteora.edge.v1', wallet, pool, address].join(':');
}

interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
}

export function edgePreferences(storage: Storage) {
  // A close must run after any unfinished opt-in, including after navigation.
  const writes = new Map<string, Promise<void>>();
  function write(key: string, enabled: boolean) {
    const pending = writes.get(key) ?? Promise.resolve();
    const next = pending.catch(() => {}).then(async () => {
      if (enabled) await storage.setItem(key, 'true');
      else await storage.removeItem(key);
    }).finally(() => {
      if (writes.get(key) === next) writes.delete(key);
    });
    writes.set(key, next);
    return next;
  }

  return {
    async load(key: string) {
      await writes.get(key);
      return await storage.getItem(key) === 'true';
    },
    async save(key: string, enabled: boolean) {
      try {
        await write(key, enabled);
        return { enabled, failed: false };
      } catch {
        return { enabled: !enabled, failed: true };
      }
    },
    async confirmed(change: Identity & { state: 'opened' | 'closed' }) {
      if (change.state !== 'closed') return;
      const key = edgeKey(change);
      await write(key, false).catch(() => write(key, false));
    },
  };
}
