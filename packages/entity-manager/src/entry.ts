/** Shared body of the entity-manager entrypoints (run.ts main run, run-retry.ts daily retry). Secrets are read from env, never logged. */
import os from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { rankedConfig } from './config.js';
import { pruneEditions, refreshEditions } from './discovery/editions.js';
import { BOUNDED_PUBLICATION_ENABLED } from './discovery/ranking.js';

import type pg from 'pg';

import { createJev, createOllamaLlm, type Jev, type Llm } from './clients.js';
import type { MarketsRunConfig, RunConfig } from './config.js';
import { runAssetsPass } from './assets-worker.js';
import { marketsConfig, assetsConfig, evidenceOptions, instrumentRegistry } from './config.js';
import { itemReactions } from './market-evidence/store.js';
import { runItemMarketsPass, runMarketsPass, type ItemMarketsDeps } from './markets-worker.js';
import { createPool, lagWarning, oldestReadyEntityAgeMinutes, runOnce } from './worker.js';
import { enrichmentOptions } from './config.js';
import { runEnrichmentPass } from './enrichment/jobs.js';

const need = (k: string) => {
  const v = process.env[k]?.trim();
  if (!v) throw new Error(`${k} is required`);
  return v;
};

/** Independent worker entry point. The V4 cron runs only twice an hour and
 * its entity_worker connection cannot read the public review state. */
export async function runRankedDiscovery(signal: AbortSignal) {
  const settings = rankedConfig();
  if (!settings || !BOUNDED_PUBLICATION_ENABLED) return;
  const jev = createJev({ apiToken: need('JEV_API_TOKEN') });
  const pool = createPool(need('STORY_RANKED_DATABASE_URL'));
  pool.on('error', () => console.error('Ranked discovery connection failed'));
  try {
    while (!signal.aborted) {
      const started = Date.now();
      try {
        const status = await refreshEditions(pool, { jev, ...settings });
        console.log(JSON.stringify({ event: 'story_ranked_refresh', status }));
        if (status !== 'busy') await pruneEditions(pool, settings.maxAgeMinutes);
      } catch {
        console.error('Ranked discovery storage unavailable');
      }
      const interval = settings.refreshMinutes * 60_000;
      const target = started + (1 + Math.floor((Date.now() - started) / interval)) * interval;
      while (!signal.aborted && Date.now() < target) {
        await wait(Math.min(target - Date.now(), 2_147_483_647), undefined, { signal }).catch(error => {
          if (!signal.aborted) throw error;
        });
      }
    }
  } finally {
    await pool.end();
  }
}

/** Test seams; every default is the production path. */
export type EntityManagerDeps = {
  pool?: pg.Pool;
  llm?: Llm;
  jev?: Jev;
  observations?: ItemMarketsDeps['observations'];
  runOnceImpl?: typeof runOnce;
  runMarketsPassImpl?: typeof runMarketsPass;
  /** marketsConfig() normally reads the env; tests set it directly. */
  markets?: MarketsRunConfig;
};

export async function runEntityManager(cfg: RunConfig, event: string, workerSuffix = '', deps: EntityManagerDeps = {}): Promise<void> {
  const pool = deps.pool ?? createPool(need('ENTITY_MANAGER_DATABASE_URL'));
  const jevToken = process.env.JEV_API_TOKEN?.trim();
  try {
    // inside the try so a missing OLLAMA_API_KEY still lands in the finally's pool.end() (as before #690).
    const llm = deps.llm ?? createOllamaLlm({ apiKey: need('OLLAMA_API_KEY'), model: process.env.ENTITY_MANAGER_LLM_MODEL?.trim() || 'glm-5.3-flash' });
    const jev = deps.jev ?? (jevToken ? createJev({ apiToken: jevToken }) : undefined);
    const summary = await (deps.runOnceImpl ?? runOnce)({
      pool,
      llm,
      jev,
      worker: `${process.env.ENTITY_MANAGER_WORKER?.trim() || `${os.hostname()}:${process.pid}`}${workerSuffix}`,
      limit: cfg.limit,
      scope: cfg.scope,
    });
    // #621 lag signal (main run only): age of the oldest ready row with an entity, and a WARN over the threshold (default 120 min).
    // A failing lag query is logged and never fails the run.
    let lag: number | null | undefined;
    if (workerSuffix === '') {
      try {
        lag = await oldestReadyEntityAgeMinutes(pool);
      } catch (e) {
        console.error(`entity-manager: lag check failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    console.log(JSON.stringify({ event, scope: cfg.scope ?? 'all', limit: cfg.limit, ...summary, ...(lag !== undefined ? { oldest_ready_entity_age_min: lag } : {}) }));
    const warn = lag === undefined ? null : lagWarning(lag, Number(process.env.ENTITY_MANAGER_LAG_WARN_MINUTES ?? 120));
    if (warn) console.warn(JSON.stringify(warn));
    // #1691: only committed items, independent of V4 flags and claim retries.
    if (!workerSuffix && jev && process.env.ENTITY_MANAGER_ITEM_ASSETS_ENABLED === 'true') {
      try {
        const evidence = evidenceOptions();
        await runItemMarketsPass({
          pool, jev, limit: cfg.limit, registry: evidence?.registry ?? instrumentRegistry(),
          observations: deps.observations ?? (evidence ? input => itemReactions(pool, input) : undefined),
        });
      } catch {
        console.error(JSON.stringify({ event: 'em_item_assets_retry', diagnostic: 'storage' }));
      }
    }
    // #690 entity markets pass, main run only and only when the flag is on: each main run checks up
    // to the configured batch of never-checked entities and writes their 0-3 Hyperliquid links. Its
    // own try/catch: a markets failure never fails the run, never calls em_fail and never changes
    // the exit code. The retry run (workerSuffix ':retry') never runs the markets pass.
    const markets = deps.markets ?? marketsConfig();
    if (workerSuffix === '' && markets.enabled) {
      try {
        await (deps.runMarketsPassImpl ?? runMarketsPass)({ pool, llm, limit: markets.limit });
      } catch (e) {
        console.error(`entity-manager: markets pass failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!workerSuffix) {
      const profiles = enrichmentOptions();
      if (profiles) {
        try {
          const counts = await runEnrichmentPass(pool, llm, profiles);
          console.log(JSON.stringify({ event: 'entity_profiles', ...counts }));
        } catch {
          // An interrupted lease can be reclaimed without retrying the decision.
          console.error(JSON.stringify({ event: 'entity_profiles_failed' }));
        }
      }
      const assets = assetsConfig();
      if (!assets.enabled) {
        if (process.env.ENTITY_MANAGER_ASSETS_ENABLED !== 'false') {
          console.warn('entity-manager: asset pass skipped, invalid ENTITY_MANAGER_ASSETS_ENABLED');
        }
        return;
      }
      const missing = ['EDITORIAL_ASSETS_URL', 'EDITORIAL_ASSETS_TOKEN'].filter(key => !process.env[key]?.trim());
      if (missing.length) {
        console.warn(`entity-manager: asset pass skipped, missing ${missing.join(', ')}`);
        return;
      }
      try {
        console.log(JSON.stringify({ event: 'entity_assets', ...await runAssetsPass(pool,llm,assets.limit) }));
      } catch (error) {
        const stage = error instanceof Error && error.message === 'Asset shortlist unavailable' ? 'shortlist' : 'entity_read';
        console.error(JSON.stringify({ event: 'entity_assets_failed', stage }));
      }
    }
  } finally {
    await pool.end();
  }
}
