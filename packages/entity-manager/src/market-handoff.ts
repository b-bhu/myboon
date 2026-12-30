import type pg from 'pg';
import { parseEntityHandoff, type MarketHandoff, type MarketMode } from '@myboon/contracts';
import type { Jev, Llm } from './clients.js';
import { clampTitle, DECISIONS, parseJsonReply, validateDecision, type EntityRow, type RecentItem } from './decide.js';
import { claimEvent, compare, correct, guard } from './event-claims.js';
import { HOUR } from './market-evidence/anchors.js';
import { STORY_REVIEW } from './prompt.js';

type Outcome='story'|'attached'|'corrected'|'review'|'park';
type Result={status:'disabled'|'missing'|'suppressed'|'pending'} |
  {status:'applied'|'shadow'|'replayed'; outcome:Outcome; itemId:string|null};
type Deps={pool:pg.Pool; llm:Llm; jev?:Jev; mode?:MarketMode};
type Row={
  payload:unknown; mode:MarketMode; original_key:string; outcome:Outcome|null; item_id:string|null;
};

async function read(db:Pick<pg.PoolClient,'query'>,key:string) {
  const {rows:[row]}=await db.query<Row>(`select payload,mode,original_key,outcome,item_id
    from atlas.market_handoffs where handoff_key=$1`,[key]);
  return row;
}

async function review({llm,jev}:Deps,entity:EntityRow,items:RecentItem[],h:MarketHandoff) {
  const state={entity:{name:entity.name,type:entity.type},recent_items:items,market:h};
  const question='Is this verified movement a new material story for the entity, a duplicate of a specific recent item, or background to park? A separate announcement can be a distinct event. No catalyst has been established.';
  const answer=await jev?.(state,question,[...DECISIONS]);
  const raw=await llm([
    {role:'system',content:question+' '+STORY_REVIEW+' Return JSON with decision (story, park or duplicate), reason, duplicate_of (item id), readerValue and readerReason.'},
    {role:'user',content:JSON.stringify(state)},
  ]);
  const {instrumentId,market}=h.instrument;
  const price=instrumentId+' '+(market==='perp'?'perpetual':'spot');
  const duration=(h.close-h.start)/HOUR;
  const movement=price+(h.direction==='up'?' rose ':' fell ')+Math.abs(h.changePct)+'%';
  // The reviewer controls disposition and reader value, never the quoted
  // magnitude, time or cause. Editor receives the original numeric evidence.
  return validateDecision({...parseJsonReply(raw),title:clampTitle(movement+' in '+duration+'h'),
    summary:movement+' over the '+duration+'-hour interval ending '+new Date(h.close).toISOString()+'.'},
    items,answer?.choice);
}

// No DB transaction spans a model call. The durable key, canonical event,
// item and EM receipt are checked/committed together after review.
export async function processMarketHandoff(deps:Deps,key:string,
    recent:(db:pg.Pool,id:string)=>Promise<RecentItem[]>):Promise<Result> {
  const {pool,mode}=deps;
  if (mode!=='live' && mode!=='shadow') return {status:'disabled'};
  const row=await read(pool,key);
  if (!row) return {status:'missing'};
  if (row.mode!==mode) return {status:'suppressed'};
  if (row.outcome) return {status:'replayed',outcome:row.outcome,itemId:row.item_id};
  const parsed=parseEntityHandoff(row.payload);
  if (parsed.kind!=='market' || parsed.handoff.key!==key) throw Error('Invalid market handoff');
  const h=parsed.handoff;
  const {rows:[entity]}=await pool.query<EntityRow>('select id,slug,name,type,summary from atlas.entities where id=$1',[h.entityId]);
  if (!entity) return {status:'missing'};
  const d=await review(deps,entity,await recent(pool,entity.id),h);
  const db=await pool.connect();
  try {
    await db.query('begin');
    if (!await guard(db,entity)) throw Error('Event guard unavailable');
    const current=await read(db,key);
    if (current.outcome) {
      await db.query('rollback');
      return {status:'replayed',outcome:current.outcome,itemId:current.item_id};
    }
    const finish=async(outcome:Outcome,reason:string,itemId:string|null=null):Promise<Result>=>{
      const write=await db.query(`update atlas.market_handoffs set outcome=$2,reason=$3,item_id=$4
        where handoff_key=$1 and outcome is null`,[key,outcome,reason.slice(0,500),itemId]);
      if (write.rowCount!==1) throw Error('Lost market handoff');
      await db.query('commit');
      return {status:mode==='shadow'?'shadow':'applied',outcome,itemId};
    };
    const {rows:[identity]}=await db.query('select atlas.market_handoff_identity($1) as id',[key]);
    if (identity.id!==entity.id) return await finish('review','Identity no longer unique');
    const {event,match}=await compare(db,entity.id,h);
    if (current.original_key!==key) {
      const first=await read(db,current.original_key);
      if (!first?.outcome) {
        await db.query('rollback');
        return {status:'pending'};
      }
      if (first.mode!==mode || !first.item_id || match.kind!=='linked' || match.row.item_id!==first.item_id)
        return await finish('park','No live original for this evidence revision');
    }
    if (match.kind==='review' || (d.decision==='duplicate' &&
        (match.kind!=='linked' || match.row.item_id!==d.duplicate_of)))
      return await finish('review','Uncertain overlap');
    if (match.kind==='linked' && !match.correction) {
      if (mode==='shadow') return await finish('attached','Existing development');
      await claimEvent(db,entity.id,match.row.item_id,h,event,false);
      return await finish('attached','Existing development',match.row.item_id);
    }
    if (d.decision!=='story' || !d.readerValue || !d.readerReason) return await finish('park',d.reason);
    if (match.kind==='linked') {
      if (mode==='shadow') return await finish('corrected',d.readerReason);
      await claimEvent(db,entity.id,match.row.item_id,h,event,false,true);
      await correct(db,match.row.item_id,key,d);
      return await finish('corrected',d.readerReason,match.row.item_id);
    }
    if (mode==='shadow') return await finish('story',d.readerReason);
    const {rows:[item]}=await db.query(`insert into atlas.entity_items
      (item_key,title,summary,main_entity_id,occurred_at,angle,story_automated,story_reason,story_reviewed_at)
      values($1,$2,$3,$4,$5,'new_story',true,$6,now()) returning id`,
      [key,d.title,d.summary,entity.id,new Date(h.close),d.readerReason]);
    await claimEvent(db,entity.id,item.id,h,event,true);
    return await finish('story',d.readerReason,item.id);
  } catch(error) {
    await db.query('rollback').catch(()=>{});
    throw error;
  } finally { db.release(); }
}
