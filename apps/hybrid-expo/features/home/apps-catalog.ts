import { visibleApp } from '@/lib/app-availability';
export const catalog = [
  { task: 'Trade', id: 'spot', name: 'Spot', purpose: 'Explore tokens and prices', route: '/spot' },
  { task: 'Trade', id: 'swap', name: 'Wallet Swap', purpose: 'Exchange tokens on Solana', route: 'swap' },
  { task: 'Trade', id: 'phoenix', name: 'Phoenix', purpose: 'Trade perpetual futures', route: '/markets/phoenix' },
  { task: 'Predict', id: 'polymarket', name: 'Polymarket', purpose: 'Explore event outcomes', route: '/markets/polymarket' },
  { task: 'Earn', id: 'meteora', name: 'Meteora', purpose: 'Provide liquidity in a price range', route: '/markets/meteora' },
  { task: 'Earn', id: 'orca', name: 'Orca', purpose: 'Explore Whirlpools (Read only)', route: '/markets/orca' },
  { task: 'Earn', id: 'raydium', name: 'Raydium', purpose: 'Browse CLMM pools (Read only)', route: '/markets/raydium' },
  { task: 'Earn', id: 'kamino', name: 'Kamino', purpose: 'Check supply rates (Read only)', route: '/markets/kamino' },
] as const;

export type CatalogEntry = typeof catalog[number];

export function appGroups(enabled: (entry: CatalogEntry) => boolean = () => true) {
  return ['Trade', 'Predict', 'Earn'].map(task => ({
    task, entries: catalog.filter(entry => entry.task === task && visibleApp(entry.id) && enabled(entry)),
  })).filter(group => group.entries.length);
}

export function launchApp(entry: CatalogEntry, navigate: (route: CatalogEntry['route']) => void) {
  try {
    if (!visibleApp(entry.id)) return entry.id;
    navigate(entry.route);
    return null;
  } catch {
    return entry.id;
  }
}
