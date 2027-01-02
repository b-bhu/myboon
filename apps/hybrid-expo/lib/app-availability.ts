/**
 * Shared release policy. Never use navigation params, saved preferences or
 * account data as authorization. New exposure needs a reviewed policy change.
 * Keep account history, pending-operation reconciliation and exits separate.
 */
export type Product = 'spot' | 'swap' | 'meteora' | 'phoenix' | 'polymarket' | 'orca' | 'raydium' | 'kamino';
export type Access = 'hidden' | 'discovery' | 'enabled';

export function availability(id: string, release: boolean): Access {
  switch (id) {
    case 'spot': return 'enabled';
    case 'swap':
    case 'meteora':
    case 'phoenix':
    case 'polymarket': return release ? 'discovery' : 'enabled';
    case 'orca':
    case 'raydium':
    case 'kamino': return release ? 'hidden' : 'discovery';
    default: return 'hidden';
  }
}

// Expo inlines NODE_ENV for bundles. CI can exercise the same restrictions
// without building a client. A preview flag cannot relax a shipping build.
const release = process.env.NODE_ENV === 'production' || process.env.EXPO_PUBLIC_RELEASE_1 === '1';
export function visibleApp(id: string) { return availability(id, release) !== 'hidden'; }
export function allowsEntry(id: string) { return availability(id, release) === 'enabled'; }
export function requireEntry(id: string) {
  if (!allowsEntry(id)) throw new Error('New transactions are unavailable in this build.');
}
export function canExecutePosition(action: string) {
  switch (action) {
    case 'claim':
    case 'remove_liquidity':
    case 'close_position': return true;
    case 'create_position':
    case 'add_liquidity':
    case 'place_limit_order': return allowsEntry('meteora');
    default: return false;
  }
}
