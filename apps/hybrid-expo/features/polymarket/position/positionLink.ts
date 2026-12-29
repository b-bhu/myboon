import type { Position, SecureClient } from '@polymarket/client';
import { mapSdkPosition } from '@myboon/shared/wallet-summary';
import { hasInspectionParams } from '../polymarket.navigation';

export type PositionLink = { conditionId: string; slug?: string; outcomeIndex?: 0 | 1 };

export function parsePositionLink(params: Record<string, unknown>): PositionLink | 'inspection' | null {
  const { conditionId, slug, outcomeIndex, ...extra } = params;
  // The legacy Wallet path already carries conditionId and may carry outcomeIndex.
  // All richer identities must go through the public, read-only verifier.
  if (hasInspectionParams(extra)) return 'inspection';
  if (typeof conditionId !== 'string' || !/^0x[0-9a-f]{64}$/i.test(conditionId)
    || (slug !== undefined && (typeof slug !== 'string' || !slug.trim()))
    || (outcomeIndex !== undefined && outcomeIndex !== '0' && outcomeIndex !== '1')) return null;
  return {
    conditionId, slug,
    outcomeIndex: outcomeIndex === undefined ? undefined : outcomeIndex === '0' ? 0 : 1,
  };
}

/** Validate raw SDK rows before the portfolio mapper can default a missing index to zero. */
export async function readLinkedPosition(client: SecureClient, target: PositionLink, wallet: string) {
  const account = wallet.toLowerCase();
  if (!account || client.account.wallet.toLowerCase() !== account) return null;
  let selected: Position | undefined;
  for await (const page of client.listPositions()) {
    for (const row of page.items) {
      if (row.conditionId.toLowerCase() !== target.conditionId.toLowerCase()) continue;
      if (row.wallet.toLowerCase() !== account || (row.outcomeIndex !== 0 && row.outcomeIndex !== 1)) return null;
      if (target.outcomeIndex !== undefined && row.outcomeIndex !== target.outcomeIndex) continue;
      if (selected || !row.assetId || !row.outcome?.trim()) return null;
      selected = row;
    }
  }
  if (!selected || client.account.wallet.toLowerCase() !== account) return null;
  if (target.slug && selected.slug !== target.slug && selected.eventSlug !== target.slug) return null;
  return mapSdkPosition(selected);
}
