import type { Receipt } from './execution';

// Keep the legacy key. A single legacy record becomes a list on the next write.
export function receipts(
  storage: {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
  },
  authority: string,
  symbol: string,
) {
  const key = 'phoenix:v2:' + authority + ':' + symbol;
  async function history(): Promise<Receipt[]> {
    const raw = await storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    if (rows.some((r) => r?.symbol !== symbol || typeof r.signature !== 'string' || !r.signature))
      throw Error('Invalid Phoenix history');
    return rows;
  }
  return {
    history,
    load: async () => (await history())[0] ?? null,
    async save(receipt: Receipt) {
      if (receipt.symbol !== symbol) throw Error('Market mismatch');
      const previous = await history();
      await storage.setItem(
        key,
        JSON.stringify([receipt, ...previous.filter((r) => r.signature !== receipt.signature)]),
      );
      // Session serializes writes for this authority through dispatch.
      return () => storage.setItem(key, JSON.stringify(previous));
    },
  };
}
