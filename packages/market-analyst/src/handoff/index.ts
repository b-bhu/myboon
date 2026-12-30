import type pg from 'pg';
import { marketHandoffKey, marketHandoffSchema, type MarketMode } from '../../../contracts/src/signal-metadata.js';
import { fingerprint } from '../../../entity-manager/src/research/adapters.js';
import { VERSION, type Report } from '../investigation/index.js';
import { evaluate, POLICY, type Receipt } from '../watchlist/index.js';
import { eventId } from '../watchlist/store.js';
import { instrumentKey } from '../windows.js';

type Evidence = {receipt:Receipt; report:Report; first:string; historical:boolean};

// Only approved IDs and the exact measurement cross the boundary. No
// inferred cause, raw research prose, synthetic signal or Scout identity.
function translate({receipt:e,report:r,first}:Evidence) {
  if (r.kind!=='entity' || e.kind!=='decision' || e.policy!==POLICY || e.decision!=='publish' ||
      e.id!==eventId('report',r.observationId,r.version) || e.evidenceVersion!==r.version ||
      e.observationId!==r.observationId || e.cutoff!==r.cutoff || e.investigationId!==r.investigationId ||
      e.entityId!==r.entityId || r.investigationId!==fingerprint([VERSION,r.observationId]) ||
      r.contradictions.length || !r.observationIds.includes(r.observationId)) return;
  const finding=evaluate(r,e.participation);
  if (e.eligible ? (Number(first)!==r.version || finding.decision!=='publish' || e.reason!==finding.reason) :
      (Number(first)>=r.version || e.reason!=='evidence_appended' || finding.reason==='invalid_observation')) return;
  const {kind,schedule,...instrument}=r.instrument.target.instrument;
  const w=r.window;
  const approved=r.facts.filter(f=>f.status==='supported' && f.observedAt<=r.cutoff &&
    f.publishedAt<=r.cutoff && f.availableAt<=r.cutoff && f.references.length);
  if (!approved.some(f=>f.evidenceIds.includes(w.id) && f.definition==='market.change' &&
      f.instrument===instrumentKey(instrument) && f.origin===instrument.venue && f.unit==='%' &&
      f.value===r.observation.changePct && f.period===w.start+'/'+w.close && f.observedAt===w.close &&
      f.availableAt===w.retrievedAt)) return;
  const parsed=marketHandoffSchema.safeParse({
    kind:'market',schema_version:1,key:marketHandoffKey(r.investigationId,r.version),
    receiptId:e.id,policy:e.policy,investigationId:r.investigationId,observationId:r.observationId,
    evidenceVersion:r.version,entityId:r.entityId,instrument,windowId:w.id,
    start:w.start,close:w.close,availableAt:w.retrievedAt,cutoff:r.cutoff,
    direction:r.observation.direction,changePct:r.observation.changePct,
    origin:{provider:instrument.provider,references:w.references},
    evidenceIds:[...new Set(approved.flatMap(f=>f.evidenceIds))],
  });
  return parsed.success ? parsed.data : undefined;
}

export async function queueMarketHandoff(pool:pg.Pool,receiptId:string,mode:MarketMode='disabled') {
  if (mode!=='shadow' && mode!=='live') return {status:'disabled'} as const;
  const {rows:[source]}=await pool.query<Evidence>(`select e.receipt,r.report,first.version as first,
      exists(select 1 from atlas.market_investigations h where h.observation_id=e.observation_id
        and h.version<=e.version and h.historical) as historical
    from atlas.market_watch_events e join atlas.market_investigations r using(observation_id,version)
    join atlas.market_watch_events first on first.observation_id=e.observation_id and first.eligible
    where e.id=$1 and r.report is not null`,[receiptId]);
  if (!source || (source.historical && mode==='live')) return {status:'ineligible'} as const;
  const h=translate(source);
  if (!h) return {status:'ineligible'} as const;
  const base=marketHandoffKey(h.investigationId,Number(source.first));
  const inserted=await pool.query(`insert into atlas.market_handoffs(handoff_key,receipt_id,original_key,mode,payload)
    values($1,$2,$3,$4,$5) on conflict do nothing`,[h.key,receiptId,base,mode,h]);
  if (inserted.rowCount) return {status:'queued',key:h.key} as const;
  const {rows:[prior]}=await pool.query('select mode from atlas.market_handoffs where handoff_key=$1',[h.key]);
  if (prior?.mode!==mode) return {status:'suppressed'} as const;
  return {status:'replayed',key:h.key} as const;
}
