import type pg from 'pg';
import type { Instrument } from '../../entity-manager/src/market-evidence/anchors.js';
import { marketAdapters } from '../../entity-manager/src/market-evidence/providers.js';
import { collect, expected, HOUR, rangeFor, resolveTargets, type Target, type Reference } from './windows.js';
import { claim, finish, queue, type Lease } from './store.js';

export type Settings = {
  registry: Instrument[]; allow: Reference[]; concurrency: number; budget: number; provider: number;
};
export function settings(env: NodeJS.ProcessEnv): Settings | null {
  if (env.MARKET_ANALYST_ENABLED !== 'true') return null;
  const list = (key: string) => {
    const value = JSON.parse(env[key] ?? '[]');
    if (!Array.isArray(value) || value.some(v=>!v || typeof v.assetId !== 'string' || (key === 'MARKET_ANALYST_PRIMARY' && typeof v.cohort !== 'string')))
      throw Error('Invalid market configuration');
    return value;
  };
  function limit(name: string, max: number) {
    const value = Number(env[name] ?? max);
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw Error('Invalid market limits');
    return value;
  }
  return {
    registry: list('ENTITY_MANAGER_VERIFIED_INSTRUMENTS'), allow: list('MARKET_ANALYST_PRIMARY'),
    concurrency: limit('MARKET_ANALYST_CONCURRENCY',4), budget: limit('MARKET_ANALYST_BUDGET',120),
    provider: limit('MARKET_ANALYST_PROVIDER_LIMIT',120),
  };
}

function retryAt(value: string | null, now: number) {
  if (!value) return now + HOUR;
  const until = /^\d+$/.test(value) ? now + Number(value)*1000 : Date.parse(value);
  return Number.isSafeInteger(until) && until > now ? until : now + HOUR;
}

type Deps = { pool: pg.Pool; clock: () => number; request: typeof fetch };
async function observe({request,clock}: Deps, target: Target, lease: Lease, end: number) {
  const m = target.instrument;
  const slots = expected(m,end,lease.through ?? lease.bootstrapFrom);
  const empty = { windows: [], through: lease.through };
  if (!slots.length) return { ...empty, reason: m.schedule !== 'continuous' &&
    (m.schedule.from > end || m.schedule.until <= end) ? 'no_calendar' : 'closed' };
  // #1692's CoinGecko spot adapter supplies *rolling* 24h volume only.
  // It cannot substantiate hourly turnover. Admit only complete candle feeds.
  if (m.provider === 'coingecko') return { ...empty, reason:'unsupported_turnover' };
  const range = rangeFor(slots);
  const eligible = slots.filter(s=>s.close <= range.to);
  let retryAfter: number | undefined;
  const adapters = marketAdapters(clock,async (url,options) => {
    const response = await request(url,options);
    if (response.status === 429 || response.headers.has('retry-after'))
      retryAfter = retryAt(response.headers.get('retry-after'),clock());
    return response;
  });
  try {
    const points = await adapters[m.provider](m,range,AbortSignal.timeout(10_000));
    const windows = collect(target,eligible,points,clock(),end);
    const hours = new Set(windows.filter(w=>w.duration===1).map(w=>w.close));
    const fourHours = new Set(windows.filter(w=>w.duration===4).map(w=>w.close));
    let through = lease.through;
    for (const slot of eligible) {
      const needsFour = slot.session === null || slot.index >= 3;
      if (!hours.has(slot.close) || (needsFour && !fourHours.has(slot.close))) break;
      through = slot.close;
    }
    // No advance over a gap. The next check refetches the missing interval,
    // including three earlier hours required by rolling four-hour windows.
    const reason = through !== eligible.at(-1)?.close ? 'gap'
      : through !== slots.at(-1)?.close ? 'catch_up' : through! <= end-HOUR ? 'closed' : 'covered';
    return { windows, through, reason };
  } catch {
    return { ...empty, reason: retryAfter ? 'rate_limit' : 'provider_failure', retryAfter };
  }
}

export async function runCycle(config: Settings | null, deps: Deps) {
  if (!config) return { mode:'disabled' as const };
  const limits = config;
  const { clock,pool } = deps;
  const end = Math.floor(clock()/HOUR)*HOUR;
  const {targets,rejected} = resolveTargets(config.allow, config.registry);
  const pending = await queue(pool,targets,end);
  const counts: Record<string,number> = { invalid_mapping:rejected.length };
  const add = (key:string) => { counts[key] = (counts[key] ?? 0)+1; };
  let next = 0;
  async function drain() {
    while (next < pending.length && clock() < end + HOUR) {
      const target = pending[next++];
      const lease = await claim(pool,target,end,clock(),limits);
      if (!lease) { add('deferred'); continue; }
      const outcome = await observe(deps,target,lease,end);
      add(await finish(pool,target,lease,outcome,clock()) ? outcome.reason : 'lost_lease');
    }
  }
  await Promise.all(Array.from({length: Math.min(pending.length,config.concurrency)},drain));
  return { mode:'shadow' as const, end, counts };
}
