import type pg from 'pg';
import type { Jev, Llm } from '../clients.js';
import { profileApprovals } from '../config.js';
import { isEntityId, utcCutoff } from '../profile.js';
import { loadReplayInputs } from '../worker.js';
import { canonical, checkSelection, digest, planHistory, validatePlan, type Context, type Plan,
  type RawInput, type Selection } from './plan.js';

type Auth = { batchId:string; digest:string; reviewer:string; approvedAt:string };
type Db = Pick<pg.PoolClient,'query'>;
type Report = { batchId:string; digest:string; total:number; completed:number; reverted:number;
  failures:number; rollbackStarted:boolean; events: {decisionId:string; outcome:string; reason:string}[] };

export async function checkOperator(db: Db) {
  if (!(await db.query("select current_user = 'service_role' as authorized")).rows[0]?.authorized) throw Error('Forbidden');
}

// Materialize all inputs under one read-only snapshot. No transaction, claim,
// model write, queue or audit action survives preview (including failed reads).
export async function preview(db: pg.Pool, selection: Selection, deps: {llm:Llm; jev?:Jev; now?:Date}) {
  checkSelection(selection);
  const client = await db.connect();
  const contexts = new Map<string,Context>();
  const legacy = profileApprovals();
  let snapshot: string;
  let rows: RawInput[];
  let broken = false;
  try {
    await client.query('begin isolation level repeatable read read only');
    await checkOperator(client);
    const scan = (await client.query('select atlas.replay_snapshot($1::jsonb,$2::timestamptz) as result',
      [selection === 'all' ? null : JSON.stringify(selection),deps.now ?? null])).rows[0]?.result;
    rows = scan?.rows;
    snapshot = scan?.snapshot;
    if (!utcCutoff(snapshot) || !Array.isArray(rows) || rows.length !== scan.count ||
        (selection !== 'all' && selection.length !== rows.length)) throw Error('Incomplete replay snapshot');
    for (const row of rows) {
      if (row.problem || row.links.length || !row.occurredAt || !row.approval) continue;
      const context = await loadReplayInputs(client,row.entityId,row.occurredAt,legacy,true);
      if (!context || context.knowledge.availability === 'unavailable') throw Error('Incomplete replay evidence');
      contexts.set(row.decisionId,context);
    }
    await client.query('commit');
  } catch (error) {
    try { await client.query('rollback'); } catch { broken = true; }
    throw error;
  } finally { client.release(broken); }
  return planHistory(rows,snapshot,selection === 'all' ? 'all' : 'selection',digest(legacy),contexts,deps);
}

export async function approve(db: Db, plan: Plan, confirmation: string, reviewer: string): Promise<Auth> {
  validatePlan(plan);
  if (confirmation !== plan.digest || !plan.manifest.units.length) throw Error('Approval mismatch');
  await checkOperator(db);
  const {rows} = await db.query('select atlas.approve_replay($1,$2,$3) as approval',
    [canonical(plan.manifest),confirmation,reviewer]);
  return rows[0].approval;
}

export async function status(db:Db, batch:string): Promise<Report> {
  if (!isEntityId(batch)) throw Error('Invalid batch');
  await checkOperator(db);
  const {rows} = await db.query('select atlas.replay_status($1) as report',[batch]);
  if (!rows[0]?.report) throw Error('Unknown batch');
  return rows[0].report;
}

export async function applyUnit(db:Db, approval:Auth, operator:string, index:number): Promise<string> {
  const {rows} = await db.query('select atlas.apply_replay_unit($1,$2,$3) as outcome',[approval,operator,index]);
  return rows[0].outcome;
}

export async function applyPlan(db:Db, plan:Plan, approval:Auth, operator:string) {
  validatePlan(plan);
  if (!approval || !isEntityId(approval.batchId) || approval.digest !== plan.digest ||
      !utcCutoff(approval.approvedAt) || !approval.reviewer || plan.manifest.legacyPolicy !== digest(profileApprovals())) {
    throw Error('Approval mismatch');
  }
  await checkOperator(db);
  // Each statement commits independently. Failed units and their blocked
  // dependants are recorded by the database, including for direct RPC retries.
  for (let i=0;i<plan.manifest.units.length;i++) await applyUnit(db,approval,operator,i);
  return status(db,approval.batchId);
}

export async function rollback(db:Db, batch:string, confirmation:string, operator:string) {
  if (!isEntityId(batch) || confirmation !== batch) throw Error('Rollback confirmation required');
  const { total } = await status(db,batch);
  for (let i=total-1;i>=0;i--) await db.query('select atlas.rollback_replay_unit($1,$2,$3,$4)',
    [batch,confirmation,operator,i]);
  return status(db,batch);
}
