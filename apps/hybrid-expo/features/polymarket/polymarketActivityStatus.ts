/**
 * PolymarketActivityStatus + its labels — the pure half of
 * `polymarketActivityState` (#847). The state module itself pulls the
 * @polymarket/client graph through `positionSellQuotes`, so plain builders
 * (Orders tab) import this SDK-free module instead; `tsx --test` can load it.
 */

export type PolymarketActivityStatus =
  | 'syncing'
  | 'waiting_to_match'
  | 'cancel_requested'
  | 'active'
  | 'ready_to_collect'
  | 'collecting'
  | 'closed_won'
  | 'closed_lost'
  | 'failed';

export function getPolymarketActivityStatusLabel(status: PolymarketActivityStatus): string {
  switch (status) {
    case 'syncing':
      return 'Syncing with market';
    case 'waiting_to_match':
      return 'Waiting to match';
    case 'cancel_requested':
      return 'Cancel requested';
    case 'active':
      return 'Active';
    case 'ready_to_collect':
      return 'Ready to collect';
    case 'collecting':
      return 'Collecting';
    case 'closed_won':
      return 'Settled win';
    case 'closed_lost':
      return 'Settled loss';
    case 'failed':
      return 'Needs attention';
  }
}
