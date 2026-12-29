/** Shared body of the entity-manager entrypoints (run.ts main run, run-retry.ts daily retry). Secrets are read from env, never logged. */
import os from 'node:os';

import type pg from 'pg';

import { createJev, createOllamaLlm, type Jev, type Llm } from './clients.js';
import type { MarketsRunConfig, RunConfig } from './config.js';
import { runAssetsPass } from './assets-worker.js';
import { marketsConfig, assetsConfig, evidenceOptions, instrumentRegistry } from './config.js';
import { itemReactions } from './market-evidence/store.js';
import { runItemMarketsPass, runMarketsPass, type ItemMarketsDeps } from './markets-worker.js';
import { createPool, lagWarning, oldestReadyEntityAgeMinutes, runOnce } from './worker.js';

const need = (k: string) => {
  const v = process.env[k]?.trim();
  if (!v) throw new Error(`${k} is required`);
  return v;
};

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
