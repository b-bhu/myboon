import { isEntityId } from './profile.js';

/** Operator-verified issuer/instrument mappings for one live signal. The registry
 * confirms each UUID. Names, tickers and venue symbols never authorize a link. */
export function configuredCandidateIds(
  entityId: string, signalId: string, raw = process.env.ENTITY_MANAGER_ASSET_CANDIDATES,
): string[] | null {
  if (!raw || !isEntityId(entityId) || !signalId.trim()) return null;
  let mappings: unknown;
  try { mappings = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(mappings)) return null;
  const matches = mappings.filter(row => isEntityId(row?.entityId) &&
    row.entityId.toLowerCase() === entityId.toLowerCase() && row.signalId === signalId);
  if (matches.length !== 1) return null;
  const [entry] = matches;
  const ids: unknown = entry.assetIds;
  if (Object.keys(entry).some(key => !['entityId', 'signalId', 'assetIds'].includes(key)) ||
      !Array.isArray(ids) || !ids.every(isEntityId)) return null;
  return [...new Set(ids.map(id => id.toLowerCase()))].sort();
}

/** Snapshot consumers may omit unmapped instruments. The association worker
 * must distinguish missing authorization from an explicitly reviewed []. */
export function verifiedCandidateIds(
  entityId: string, signalId: string, raw = process.env.ENTITY_MANAGER_ASSET_CANDIDATES,
): string[] {
  return configuredCandidateIds(entityId, signalId, raw) ?? [];
}
