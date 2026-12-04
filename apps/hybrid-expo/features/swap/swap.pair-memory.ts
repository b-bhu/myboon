import type { SwapPendingStorage } from '@/features/swap/swap.pending';
import type { SwapToken } from '@/features/swap/swap.types';

const STORAGE_KEY = '@myboon/swap/last-pair/v1';

export interface SwapPair {
  input: SwapToken;
  output: SwapToken;
}

export interface SwapPairMemory {
  load(walletAddress: string): Promise<SwapPair | null>;
  save(walletAddress: string, pair: SwapPair): Promise<void>;
}

function asToken(value: unknown): SwapToken | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<SwapToken>;
  if (
    typeof row.address !== 'string' ||
    typeof row.symbol !== 'string' ||
    typeof row.name !== 'string' ||
    typeof row.decimals !== 'number' ||
    !Number.isInteger(row.decimals) ||
    row.decimals < 0 ||
    row.decimals > 18
  )
    return null;
  return {
    address: row.address,
    symbol: row.symbol,
    name: row.name,
    decimals: row.decimals,
    ...(typeof row.logoURI === 'string' ? { logoURI: row.logoURI } : {}),
  };
}

async function readAll(storage: SwapPendingStorage): Promise<Record<string, unknown>> {
  try {
    const raw = await storage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * The last pair a wallet swapped (spec section 3.1), kept per wallet address.
 * Storage trouble never blocks the swap screen: a failed read is "no pair yet",
 * a failed write is dropped.
 */
export function createSwapPairMemory(storage: SwapPendingStorage): SwapPairMemory {
  return {
    async load(walletAddress) {
      const entry = (await readAll(storage))[walletAddress];
      if (!entry || typeof entry !== 'object') return null;
      const input = asToken((entry as { input?: unknown }).input);
      const output = asToken((entry as { output?: unknown }).output);
      return input && output && input.address !== output.address ? { input, output } : null;
    },
    async save(walletAddress, pair) {
      try {
        const all = await readAll(storage);
        const strip = (token: SwapToken) => ({
          address: token.address,
          symbol: token.symbol,
          name: token.name,
          decimals: token.decimals,
          ...(token.logoURI ? { logoURI: token.logoURI } : {}),
        });
        all[walletAddress] = { input: strip(pair.input), output: strip(pair.output) };
        await storage.setItem(STORAGE_KEY, JSON.stringify(all));
      } catch {
        // Remembering the pair is a nicety; ignore a storage failure.
      }
    },
  };
}
