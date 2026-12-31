export type OddsFormat = 'probability' | 'decimal' | 'points';

const STORAGE_KEY = 'odds_format';

export function formatOdds(price: number | null, format: OddsFormat): string {
  if (price === null || price <= 0 || price >= 1) {
    if (price === null) return '—';
    if (price <= 0) return format === 'probability' ? '0%' : format === 'decimal' ? '∞' : '+∞';
    if (price >= 1) return format === 'probability' ? '100%' : format === 'decimal' ? '1.00' : '+0';
  }
  switch (format) {
    case 'probability':
      return `${Math.round(price * 100)}%`;
    case 'decimal':
      return (1 / price).toFixed(2);
    case 'points':
      return `+${Math.round(((1 / price) - 1) * 100)}`;
  }
}

type OddsStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

export function createOddsFormatStore(storage: OddsStorage) {
  let format: OddsFormat = 'probability';
  let revision = 0;
  let writes = Promise.resolve();
  const listeners = new Set<() => void>();

  function publish(next: OddsFormat) {
    if (format === next) return;
    format = next;
    listeners.forEach(listener => listener());
  }

  async function restore(version: number) {
    await writes;
    if (version !== revision) return;
    let stored: string | null;
    try {
      stored = await storage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    if (version !== revision) return;
    publish(stored === 'decimal' || stored === 'points' ? stored : 'probability');
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    if (listeners.size === 1) void restore(++revision);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) revision++;
    };
  }

  function setFormat(next: OddsFormat) {
    revision++;
    // Serialize selections so a slower earlier write cannot win on relaunch.
    writes = writes.then(() => storage.setItem(STORAGE_KEY, next)).catch(() => {
      // Keep the in-session choice and allow the next selection to retry.
    });
    publish(next);
  }

  return { subscribe, getSnapshot: () => format, setFormat };
}
