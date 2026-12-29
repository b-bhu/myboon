import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { DAY, MINUTE, expected, type Target, type Window } from './windows.js';

export type Lease = { token: string; through: number | null; bootstrapFrom: number | null };
export type Limits = { budget: number; provider: number; concurrency: number };
type Outcome = { reason: string; windows: Window[]; through: number | null; retryAfter?: number };

async function atomic<T>(pool: pg.Pool, action: (client: pg.PoolClient)=>Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const result = await action(c);
    await c.query('commit');
    return result;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally { c.release(); }
}

export async function queue(pool: pg.Pool, targets: Target[], hour: number) {
  await pool.query('delete from atlas.market_observations where close_ms < $1',[hour-35*DAY]);
  const byKey = new Map(targets.map(t=>[t.key,t]));
  const keys = [...byKey.keys()];
  await pool.query(`insert into atlas.market_checkpoints(instrument)
    select k from unnest($1::text[]) k order by k on conflict do nothing`,[keys]);
  const {rows} = await pool.query(`select instrument from atlas.market_checkpoints where instrument=any($1)
    order by starvation desc, attempted_at nulls first, observed_through nulls first, instrument`,[keys]);
  return rows.map(r=>byKey.get(r.instrument)!);
}

// Serialize only admission, never HTTP. Reservations count even if the process
// dies before a response. Expired leases can be reclaimed on the same tick.
export async function claim(pool: pg.Pool, target: Target, hour: number, now: number, limits: Limits) {
  const {key, instrument:{provider}} = target;
  return atomic(pool, async c => {
    await c.query('select pg_advisory_xact_lock(1706,1)');
    const r = (await c.query('select * from atlas.market_checkpoints where instrument=$1 for update',[key])).rows[0];
    if (Number(r.lease_until) > now || Number(r.observed_through) >= hour ||
        (Number(r.attempted_at) >= hour && r.reason !== 'started')) return;
    const counts = (await c.query(`select count(*)::int as used,
      count(*) filter(where provider=$2)::int as provider_used,
      (select max(retry_after) from atlas.market_attempts where provider=$2 and retry_after > $3) as blocked,
      (select count(*)::int from atlas.market_checkpoints where lease_until > $3) as active
      from atlas.market_attempts where hour_ms=$1`,[hour,provider,now])).rows[0];
    if (counts.used >= limits.budget || counts.provider_used >= limits.provider ||
        counts.blocked || counts.active >= limits.concurrency) {
      const reason = counts.blocked ? 'retry_after' : counts.active >= limits.concurrency ? 'busy' : 'budget';
      await c.query(`update atlas.market_checkpoints set reason=$2, starvation=starvation+1, deferred_at=$3
        where instrument=$1 and deferred_at is distinct from $3`,[key,reason,hour]);
      return;
    }
    const token = randomUUID();
    await c.query(`insert into atlas.market_attempts(lease,instrument,provider,hour_ms,attempted_at)
      values($1,$2,$3,$4,$5)`,[token,key,provider,hour,now]);
    // Preserve the lower bound across restarts even when the very first
    // requested candle is missing. It is not a confirmed checkpoint.
    const bootstrapFrom = r.bootstrap_from === null
      ? expected(target.instrument,hour,null)[0]?.start ?? null : Number(r.bootstrap_from);
    await c.query(`update atlas.market_checkpoints set lease=$2, lease_until=$3, attempted_at=$4,
      bootstrap_from=$5, reason='started', starvation=0 where instrument=$1`,[key,token,now+2*MINUTE,now,bootstrapFrom]);
    return { token, bootstrapFrom, through: r.observed_through === null ? null : Number(r.observed_through) };
  });
}

export async function finish(pool: pg.Pool, target: Target, lease: Lease, result: Outcome, now: number) {
  return atomic(pool,async c=>{
    const accepted = await c.query(`update atlas.market_checkpoints set lease=null, lease_until=null,
      reason=$3, observed_through=greatest(observed_through,$4)
      where instrument=$1 and lease=$2 and lease_until > $5`,
      [target.key,lease.token,result.reason,result.through,now]);
    if (!accepted.rowCount) return false;
    const {schedule, ...identity} = target.instrument;
    const instrument = { ...identity, cohort:target.cohort, schedule:schedule==='continuous' ? 'continuous':'session' };
    await c.query(`insert into atlas.market_observations(instrument,duration,close_ms,observation_id,identity,evidence)
      select $1,(w->>'duration')::bigint,(w->>'close')::bigint,w->>'id',$2,w
      from jsonb_array_elements($3::jsonb) w on conflict do nothing`,
      [target.key,instrument,JSON.stringify(result.windows)]);
    await c.query(`update atlas.market_attempts set reason=$2, retry_after=$3, through_ms=$4 where lease=$1`,
      [lease.token,result.reason,result.retryAfter,result.through]);
    return true;
  });
}

export async function cite(pool: Pick<pg.Pool, 'query'>, id: string) {
  await pool.query(`insert into atlas.market_citations(observation_id,identity,evidence)
    select observation_id,identity,evidence from atlas.market_observations
    where observation_id=$1 on conflict do nothing`,[id]);
  return (await pool.query('select * from atlas.market_citations where observation_id=$1',[id])).rows[0] ?? null;
}
