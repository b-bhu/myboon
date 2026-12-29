import type pg from 'pg';

import type { Instrument } from './market-evidence/anchors.js';
import { exactMapping } from './market-evidence/providers.js';
import { isEntityId } from './profile.js';

/** A matching override wins, including an explicit []. Missing means use the
 * accepted signal. Malformed or conflicting overrides must remain retryable. */
export function configuredCandidateIds(
  entityId: string, signalId: string, raw = process.env.ENTITY_MANAGER_ASSET_CANDIDATES,
): string[] | null | undefined {
  if (!isEntityId(entityId) || !signalId.trim()) return null;
  if (raw === undefined) return undefined;
  let mappings: unknown;
  try { mappings = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(mappings)) return null;
  let ids: string[] | undefined;
  for (const entry of mappings) {
    if (!isEntityId(entry?.entityId) || typeof entry.signalId !== 'string' || !entry.signalId.trim() ||
        Object.keys(entry).some(key => !['entityId', 'signalId', 'assetIds'].includes(key)) ||
        !Array.isArray(entry.assetIds) || !entry.assetIds.every(isEntityId)) return null;
    if (entry.entityId.toLowerCase() !== entityId.toLowerCase() || entry.signalId !== signalId) continue;
    if (ids) return null;
    ids = [...new Set((entry.assetIds as string[]).map(id => id.toLowerCase()))].sort();
  }
  return ids;
}

type Origin = { entityId: string; itemId: string; revision: string; signalId: string };
type Options = { registry?: Instrument[] | null; candidateMappings?: string; automatic?: boolean };

/** Both the post-commit snapshot and the Jev pass use the same exact identity
 * rules. Only verified one-to-one CoinGecko spot mappings may resolve Scout IDs. */
export async function resolveItemCandidateIds(
  db: Pick<pg.Pool, 'query'>, item: Origin, options: Options = {},
): Promise<string[] | null> {
  const override = configuredCandidateIds(item.entityId, item.signalId, options.candidateMappings);
  if (override !== undefined) return override;
  if (options.automatic === false) return [];
  if (options.registry === null) return null;
  const registry = options.registry ?? [];
  const coins = Object.fromEntries(registry
    .filter(m => m?.provider === 'coingecko' && exactMapping(m.assetId, registry) === m)
    .map(m => [m.instrumentId, m.assetId]));
  try {
    const { rows } = await db.query<{ ids: string[] | null }>(
      'select atlas.item_asset_candidates($1,$2,$3,$4,$5::jsonb) as ids',
      [item.entityId, item.itemId, item.revision, item.signalId, JSON.stringify(coins)],
    );
    return rows[0]?.ids ?? null;
  } catch (error) {
    // #1692 can be installed first. Keep primary capture working on its own.
    if ((error as { code?: string }).code === '42883') return null;
    throw error;
  }
}
