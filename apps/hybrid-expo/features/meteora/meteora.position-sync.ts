// The P&L and wallet feeds may lag a confirmed on-chain mutation. Keep the
// chain result across navigation for a short, bounded catch-up period.
type Change = {
  wallet: string;
  pool: string;
  address: string;
  state: 'opened' | 'closed';
};

export const positionRefreshDelays = [2_000, 5_000, 10_000, 20_000];

export function createPositionSync(now = Date.now) {
  const recent = new Map<string, Change & { until: number }>();
  function prune() {
    const time = now();
    for (const [key, change] of recent) {
      if (time >= change.until) recent.delete(key);
    }
  }

  return {
    confirmed(change: Change) {
      prune();
      recent.set(`${change.wallet}:${change.pool}:${change.address}`, { ...change, until: now() + 120_000 });
    },
    reconcile<T extends { address: string }>(wallet: string, pool: string | null, items: T[]) {
      prune();
      let pending = false;
      let visible = items;
      for (const change of recent.values()) {
        if (change.wallet !== wallet || (pool !== null && change.pool !== pool)) continue;
        const present = items.some(item => item.address === change.address);
        if (present === (change.state === 'opened')) continue;
        pending = true;
        // Never invent an open row with missing range or value data.
        if (change.state === 'closed') visible = visible.filter(item => item.address !== change.address);
      }
      return { visible, pending };
    },
  };
}

export const meteoraPositionSync = createPositionSync();
