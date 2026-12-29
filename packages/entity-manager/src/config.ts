/**
 * #621 run configuration, pure so it can be tested without a database.
 *
 * Main run, flag off (default): `ENTITY_MANAGER_CLAIM_ENTITY_ONLY` unset or not exactly 'true' keeps the
 * #593 behaviour byte for byte: no scope (the worker calls atlas.em_claim) and ENTITY_MANAGER_MAX_PER_RUN
 * (default 20).
 * Main run, flag on: claim only handoffs that have an entity (atlas.em_claim_scoped 'entity'), batch
 * ENTITY_MANAGER_ENTITY_ONLY_MAX_PER_RUN (default 60).
 * Retry run (own entrypoint, own flag ENTITY_MANAGER_RETRY_ENABLED): claims only the no-entity handoffs,
 * once a day, batch ENTITY_MANAGER_RETRY_MAX_PER_RUN (default 2000).
 */
import { isStageEnabled, type ProcessEnvLike } from '@myboon/shared/v4-runtime';
import { rankedMinutes, RANKED_MAX_AGE_MINUTES } from '@myboon/shared/stories';
import { marketAdapters } from './market-evidence/providers.js';
import type { Options } from './market-evidence/store.js';
import type { ProfileApproval } from './profile.js';
import type { EnrichmentOptions } from './enrichment/jobs.js';
import { isEntityId } from './profile.js';

/** Server-only JSON list of {entity_id, batch_id, approved_at, revoked_at?}.
 * The reader checks exact IDs and dates at the decision cutoff. Never log this list. */
export function profileApprovals(env: ProcessEnvLike = process.env): readonly ProfileApproval[] {
  try {
    const parsed: unknown = JSON.parse(env.ENTITY_MANAGER_PROFILE_APPROVALS ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export type ClaimScope = 'entity' | 'no_entity';
export type RunConfig = { scope: ClaimScope | undefined; limit: number };
export type MarketsRunConfig = { enabled: boolean; limit: number };

export const ENTITY_ONLY_FLAG = 'ENTITY_MANAGER_CLAIM_ENTITY_ONLY';
export const ENTITY_ONLY_DEFAULT_BATCH = 60;
export const RETRY_DEFAULT_BATCH = 2000;

export function rankedConfig(env: ProcessEnvLike = process.env) {
  if (env.STORY_RANKED_DISCOVERY !== 'true' || env.STORY_LEGACY_DISCOVERY === 'true') return null;
  const refreshMinutes = rankedMinutes(env.STORY_RANKED_REFRESH_MINUTES, 15);
  const maxAgeMinutes = rankedMinutes(env.STORY_RANKED_MAX_AGE_MINUTES, RANKED_MAX_AGE_MINUTES);
  if (!refreshMinutes || !maxAgeMinutes) throw new Error('Invalid ranked discovery intervals');
  return { refreshMinutes, maxAgeMinutes };
}
export function assetsConfig(env: ProcessEnvLike = process.env) {
  const limit = Number(env.ENTITY_MANAGER_ASSETS_MAX_PER_RUN ?? 10);
  // Only an absent flag defaults on. Blank or malformed overrides stay off.
  const flag = env.ENTITY_MANAGER_ASSETS_ENABLED;
  return {
    enabled: flag === undefined || flag === 'true',
    limit: Number.isSafeInteger(limit) && limit > 0 ? limit : 10,
  };
}
export const MARKETS_FLAG = 'ENTITY_MANAGER_MARKETS_ENABLED';
export const MARKETS_DEFAULT_LIMIT = 10;

export function mainRunConfig(env: ProcessEnvLike = process.env): RunConfig {
  if (!isStageEnabled(ENTITY_ONLY_FLAG, env)) return { scope: undefined, limit: Number(env.ENTITY_MANAGER_MAX_PER_RUN ?? 20) };
  return { scope: 'entity', limit: Number(env.ENTITY_MANAGER_ENTITY_ONLY_MAX_PER_RUN ?? ENTITY_ONLY_DEFAULT_BATCH) };
}

export function retryRunConfig(env: ProcessEnvLike = process.env): RunConfig {
  return { scope: 'no_entity', limit: Number(env.ENTITY_MANAGER_RETRY_MAX_PER_RUN ?? RETRY_DEFAULT_BATCH) };
}

/**
 * #690 the markets pass, pure like mainRunConfig. Off unless ENTITY_MANAGER_MARKETS_ENABLED is
 * exactly 'true' (default off: the prod flag stays off until the guided backfill is done); the
 * batch is ENTITY_MANAGER_MARKETS_MAX_PER_RUN (default 10).
 */
export function marketsConfig(env: ProcessEnvLike = process.env): MarketsRunConfig {
  return {
    enabled: isStageEnabled(MARKETS_FLAG, env),
    limit: Number(env.ENTITY_MANAGER_MARKETS_MAX_PER_RUN ?? MARKETS_DEFAULT_LIMIT),
  };
}

// Identity lookup can use verified IDs without turning on provider requests.
export function instrumentRegistry(env: ProcessEnvLike = process.env): Options['registry'] | null {
  try {
    const registry: unknown = JSON.parse(env.ENTITY_MANAGER_VERIFIED_INSTRUMENTS ?? '[]');
    return Array.isArray(registry) ? registry : null;
  } catch { return null; }
}

// No registry or flag means no new database reads or provider traffic.
export function evidenceOptions(env: ProcessEnvLike = process.env): Options | undefined {
  if (env.ENTITY_MANAGER_MARKET_EVIDENCE !== 'true') return;
  const registry = instrumentRegistry(env);
  if (!registry?.length) return;
  return { registry, adapters: marketAdapters(Date.now, fetch, env.COINGECKO_PRO_API_KEY),
    candidateMappings: env.ENTITY_MANAGER_ASSET_CANDIDATES };
}

export function durableProfiles(env: ProcessEnvLike = process.env): boolean {
  return env.ENTITY_MANAGER_PROFILE_ENRICHMENT === 'true';
}

export function enrichmentOptions(env: ProcessEnvLike = process.env): EnrichmentOptions | undefined {
  if (!durableProfiles(env)) return;
  try {
    const registry = JSON.parse(env.ENTITY_MANAGER_PROFILE_SOURCES ?? '{}');
    const days = JSON.parse(env.ENTITY_MANAGER_PROFILE_FRESHNESS_DAYS ?? '{}');
    if (!registry || typeof registry !== 'object' || Array.isArray(registry) ||
        Object.entries(registry).some(([id, source]) => !isEntityId(id) || !source || typeof source !== 'object' || Array.isArray(source))) return;
    if (!days || typeof days !== 'object' || Array.isArray(days) ||
        Object.values(days).some(value => typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 3650)) return;
    const limit = Number(env.ENTITY_MANAGER_PROFILE_MAX_PER_RUN ?? 5);
    return {
      registry, days, secAgent: env.ENTITY_MANAGER_PROFILE_SEC_AGENT,
      providerVersion: env.ENTITY_MANAGER_PROFILE_PROVIDER_VERSION ?? '1',
      limit: Number.isSafeInteger(limit) && limit > 0 ? limit : 5,
    };
  } catch { return; }
}
