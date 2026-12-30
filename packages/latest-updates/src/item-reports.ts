import type pg from 'pg';
import { createHash } from 'node:crypto';
import { createJev, type Jev } from '../../entity-manager/src/clients.js';
import type { Snapshot } from '../../entity-manager/src/market-evidence/capture.js';
import { replayEvidence } from '../../entity-manager/src/market-evidence/store.js';
import { workerResearch, type Research, type Result } from '../../entity-manager/src/research/index.js';
import { editAcceptedItem } from './editor.js';
import { validateBrief } from './checks.js';
import type { ItemBrief, ItemDraft, ItemEvidence } from './types.js';
import type { RunConfig } from './config.js';
import type { Llm } from './clients.js';

type Options = {
  llm:Llm; research:Research; jev?:Jev;
  config:Pick<RunConfig,'windowHours'|'maxPerRun'|'timeoutMs'|'runBudgetMs'>;
};
type Status='published'|'stale'|'already_published';
const digest=(values:unknown[])=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const periods={ '1h':3600000, '4h':14400000, '24h':86400000, '7d':604800000 };

export function buildReportBrief(input:ItemBrief,market:readonly Snapshot[],research:readonly Result[]) {
  const b=structuredClone(input);
  const {entityId,itemId,revision}=b.item;
  const identity={entityId,itemId,revision};
  b.evidence=[];
  b.instruments=[];
  function add(e:ItemEvidence) {
    if (e.kind==='measurement' && !b.instruments.includes(e.instrument)) b.instruments.push(e.instrument);
    // A malformed earlier headline or unsupported measurement cannot veto
    // the accepted development. Nothing in the optional evidence is required.
    const next={...b,evidence:[...b.evidence,e]};
    if (!validateBrief(next)) b.evidence=next.evidence;
  }
  // Accepted handoffs arrive directly from the edition query, independently
  // of any later snapshot lookup. Publication rechecks the exact measurement.
  for (const e of input.evidence) {
    if (e.kind==='history' || (e.kind==='measurement' && e.id===e.sourceId && e.id.startsWith('market:'))) add(e);
  }
  const seen=new Set<string>();
  for (const s of market) {
    const m=s.instrument;
    if (!m || m.assetId!==s.assetId || s.entityId!==entityId || s.itemId!==itemId || s.revision!==revision ||
        s.cutoff>b.cutoff || s.eventAt!==b.item.eventAt || s.end.status!=='available' ||
        !s.end.reference || !s.end.observedAt || !s.end.retrievedAt || s.end.retrievedAt>b.cutoff ||
        s.end.price==null || !(s.end.price>0) || seen.has(s.assetId)) continue;
    seen.add(s.assetId);
    const instrument=m.instrumentId+' '+m.market;
    const quote={...identity,provider:m.provider,sourceId:s.assetId,kind:'measurement' as const,
      instrument,observedAt:s.end.observedAt,publishedAt:s.end.observedAt,availableAt:s.end.retrievedAt};
    add({...quote,id:digest([s.assetId,s.end.reference]),reference:s.end.reference,
      metric:'price',unit:m.currency,period:'instant',value:s.end.price,from:s.end.observedAt,through:s.end.observedAt});
    for(const [period,ms] of Object.entries(periods)){
      const w=s.windows[period as keyof typeof periods];
      if (!w || w.start.status!=='available' || !w.start.observedAt || !w.start.reference ||
          !w.start.retrievedAt || w.start.retrievedAt>b.cutoff || w.start.price==null || !(w.start.price>0) ||
          s.end.observedAt-w.start.observedAt!==ms || w.changePct.value==null ||
          w.changePct.value!==100*(s.end.price/w.start.price-1)) continue;
      add({...quote,id:digest([s.assetId,w.start.reference,s.end.reference,period]),
        availableAt:Math.max(w.start.retrievedAt,quote.availableAt),period,from:w.start.observedAt,
        through:s.end.observedAt,reference:w.start.reference+' to '+s.end.reference,
        metric:'change',unit:'%',value:Number(w.changePct.value.toFixed(4))});
    }
  }
  for (const {evidence:e} of research) {
    if (!e || e.entityId!==entityId || e.availableAt>b.cutoff) continue;
    const source={...identity,id:e.id,sourceId:e.id,provider:e.provider,reference:e.reference,
      observedAt:e.observedAt,publishedAt:e.availableAt,availableAt:e.availableAt};
    if (e.definition==='sec.submissions.accepted' && e.unit==='form' && typeof e.value==='string') {
      add({...source,kind:'fact',text:'The SEC accepted form '+e.value+' for the period ending '+e.period+'.'});
    } else if (typeof e.value==='number' && (e.period==='day'||e.period==='instant')) {
      const product=e.definition.includes('.perp.')?' perp':e.definition.includes('.spot')?' spot':'';
      add({...source,kind:'measurement',instrument:e.selector+product,
        metric:product?'price':'total value locked',value:e.value,unit:e.unit,period:e.period,
        from:e.observedAt-(e.period==='day'?86400000:0),through:e.observedAt});
    }
  }
  return b;
}

async function writeReport(pool:pg.Pool,draft:ItemDraft) {
  const {rows}=await pool.query<{status:Status}>('select atlas.publish_item_report($1::jsonb) as status',[draft]);
  return rows[0]!.status;
}

// An item edition is its own transaction. No pool checkout or database lock
// spans a provider request. A lost acknowledgment retries against the pointer.
export async function runItemReports(pool:pg.Pool,options:Options) {
  const {config,jev,llm,research}=options;
  const end=Date.now()+config.runBudgetMs;
  const tally={published:0,stale:0,already_published:0,fallback:0,failed:0};
  const {rows}=await pool.query<{input:ItemBrief}>(
    'select input from atlas.pending_item_reports($1,$2)',[config.maxPerRun,config.windowHours]);
  for (const {input} of rows) {
    if (Date.now()>=end) break;
    const {item,cutoff}=input;
    try {
      const attempt=await pool.query<{started:boolean}>(
        'select atlas.start_item_report($1,$2) as started',[item.itemId,item.revision]);
      if (!attempt.rows[0]?.started) { tally.stale++; continue; }
      const market=await replayEvidence(pool,item.itemId,item.revision,cutoff);
      const evidence=jev ? await research({mode:'editor',entityId:item.entityId,cutoff,market,jev,
        item:{id:item.itemId,revision:item.revision,summary:item.summary ?? item.headline}}).catch(()=>[]) : [];
      const brief=buildReportBrief(input,market,evidence);
      const edit=await editAcceptedItem(brief,llm,Math.min(end-Date.now(),config.timeoutMs));
      if (edit.kind==='fallback') { tally.fallback++; continue; }
      tally[await writeReport(pool,edit.draft)]++;
    } catch { tally.failed++; }
  }
  return tally;
}

export function itemReportOptions(pool:pg.Pool,llm:Llm,config:RunConfig,env:NodeJS.ProcessEnv):Options {
  const apiToken=env.JEV_API_TOKEN?.trim();
  return {config,llm,jev:apiToken?createJev({apiToken}):undefined,research:workerResearch(pool,env)};
}
