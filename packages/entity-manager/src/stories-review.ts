import type pg from 'pg';
import type { Llm } from './clients.js';
import { parseJsonReply } from './decide.js';
import { STORY_REVIEW } from './prompt.js';

export type Candidate = { id: string; story_revision: string; title: string; summary: string|null; main_entity_id: string };
export type Repository = {
  pending(after: string|null): Promise<Candidate[]>;
  set(row: Candidate, value: boolean, reason: string): Promise<void>;
  report(): Promise<{digest:string; pending:number; entities: Array<{id:string; pending:number; internal:number; public:number; mosaic:boolean}>}>;
};

export function reviewRepository(pool: pg.Pool): Repository {
  return {
    async pending(after) {
      return (await pool.query(`select id,story_revision,title,summary,main_entity_id from atlas.story_candidates
        where story_automated is null and ($1::uuid is null or id>$1) order by id limit 100`,[after])).rows;
    },
    async set(row,value,reason) {
      await pool.query("select atlas.review_story($1,$2,'automated',$3,$4)",[row.id,row.story_revision,value,reason]);
    },
    async report() {
      // One snapshot for the counts and activation digest, including additions during the review.
      return (await pool.query(`with counts as (
        select main_entity_id as id,count(*) filter(where story_automated is null)::int as pending,
          count(*) filter(where story_automated is not null and not coalesce(story_override,story_automated))::int as internal,
          count(*) filter(where story_automated is not null and coalesce(story_override,story_automated))::int as public,
          count(*) filter(where occurred_at<=now() and coalesce(story_override,story_automated,false))>=3 as mosaic
        from atlas.story_candidates group by main_entity_id
      ) select digest,pending::int,coalesce((select jsonb_agg(counts order by id) from counts),'[]') as entities
      from atlas.story_reconciliation`)).rows[0];
    },
  };
}

export async function reviewStories(repo: Repository, mode:'preview'|'apply'|'report', llm:Llm,
  log: (entry:unknown)=>void = () => {}) {
  let after: string|null = null;
  const failures = new Map<string,number>();
  while (mode !== 'report') {
    const batch = await repo.pending(after);
    if (!batch.length) break;
    for (const row of batch) {
      after = row.id;
      try {
        const reply = parseJsonReply(await llm([
          {role:'system',content:STORY_REVIEW + ' Return JSON only.'},
          {role:'user',content:JSON.stringify({title:row.title,summary:row.summary})},
        ]));
        if (typeof reply.readerValue !== 'boolean' || typeof reply.readerReason !== 'string' || !reply.readerReason.trim())
          throw new Error('Invalid review');
        const reason = reply.readerReason.trim().slice(0,500);
        if (mode === 'apply') await repo.set(row,reply.readerValue,reason);
        log({id:row.id,revision:row.story_revision,public:reply.readerValue,reason});
      } catch {
        failures.set(row.main_entity_id,(failures.get(row.main_entity_id) ?? 0)+1);
        log({id:row.id,revision:row.story_revision,failed:true});
      }
    }
  }
  const report = await repo.report();
  return {...report, failed:[...failures.values()].reduce((a,b)=>a+b,0),
    entities: report.entities.map(e => ({...e,failed:failures.get(e.id) ?? 0}))};
}

export async function overrideStory(pool: pg.Pool, id:string, action:string, reason:string, expected?:string) {
  if (!['public','internal','clear'].includes(action) || !reason.trim()) throw new Error('Ineligible item');
  const revision = expected ?? (await pool.query('select story_revision from atlas.story_candidates where id=$1',[id])).rows[0]?.story_revision;
  if (!revision) throw new Error('Ineligible item');
  await pool.query("select atlas.review_story($1,$2,'override',$3,$4)",
    [id,revision,action === 'clear' ? null : action === 'public',reason.trim()]);
}
