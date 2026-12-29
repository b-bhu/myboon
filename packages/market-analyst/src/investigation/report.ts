import type pg from 'pg';
import type { Snapshot } from '../../../entity-manager/src/market-evidence/capture.js';
import { reference as safeReference, type EntityProfile } from '../../../entity-manager/src/profile.js';
import type { Evidence, Research, Result } from '../../../entity-manager/src/research/index.js';
import { fingerprint, target, type Settings } from '../../../entity-manager/src/research/adapters.js';
import { expected, instrumentKey } from '../windows.js';
import { comparable, corroboration, measure, reference, type Measurement, type Registry } from './identity.js';

type Story = {
  id:string; revision:string; title:string; summary:string|null; publishedAt:number; availableAt:number;
  signalId:string|null; source:string|null; link:string|null; origin:string|null;
};
export type Context = {reason:'unmapped'|'ambiguous_entity'} | {
  entityId:string; approved:Record<string,unknown>[]; history:Story[]; quotes:Snapshot[];
};
export type Options = Settings & Registry;

// Preserve every attribution but never treat article count as source count.
// Unknown upstream identities and all prose remain context only.
export function history(rows:Story[]) {
  const origins=new Map<string,string>();
  return rows.map(({link,origin,...story})=>{
    const url=link?.split(/[?#]/)[0];
    const reference=safeReference(url) ? url : null;
    const keys=[origin && 'origin:'+origin,reference && 'url:'+reference,
      'title:'+story.title.trim().toLowerCase().replace(/\s+/g,' ')].filter((k):k is string=>!!k);
    const id=keys.map(key=>origins.get(key)).find(Boolean) ?? fingerprint(keys[0]);
    for (const key of keys) origins.set(key,id);
    return {...story,reference,origin:id,trust:'untrusted' as const};
  });
}

type Fact = {
  definition:string; evidenceIds:string[]; references:string[]; origin:string;
  period:string; unit:string; value:string|number; publishedAt:number; observedAt:number;
  availableAt:number; instrument:string|null; status:'supported'|'disputed';
};
function marketFact({ref,window:w,changePct}:Measurement):Fact {
  return {definition:'market.change',evidenceIds:[w.id],references:w.references,
    origin:ref.target.instrument.venue,period:w.start+'/'+w.close,unit:'%',value:changePct,
    publishedAt:w.close,observedAt:w.close,availableAt:w.retrievedAt,
    instrument:instrumentKey(ref.target.instrument),status:'supported'};
}
function researchFact(e:Evidence,venue?:string):Fact {
  return {definition:e.definition,evidenceIds:[e.id],references:[e.reference],
    origin:venue ?? (e.provider==='llama_chains'?'llama':e.provider),
    period:e.period,unit:e.unit,value:e.value,publishedAt:e.observedAt,observedAt:e.observedAt,
    availableAt:e.availableAt,instrument:e.instrument ?? null,status:'supported'};
}

export async function collect(db:pg.PoolClient,move:Measurement,ctx:Exclude<Context,{reason:string}>,
    profile:EntityProfile|null,cutoff:number,options:Options,research:Research,historical:boolean) {
  const {ref,window:w}=move;
  const primary=marketFact(move);
  const facts=[primary];
  // A later assessment may observe persistence or reversal. Keep the last
  // completed hourly bar separate from the original move and its benchmark.
  const last=expected(ref.target.instrument,cutoff,w.close).at(-1);
  const followUp=last ? await measure(db,ref,last.close,1,cutoff) : null;
  const subsequent=followUp && marketFact(followUp);
  if (subsequent) facts.push(subsequent);
  const origins=new Set([primary.origin]);
  const contradictions:string[][]=[];
  const missing=new Set<string>();
  const checks=new Set<string>();
  const results:Result[]=[];
  const capabilities:{id:string;order:number}[]=[];
  const instruments=new Map<string,typeof ref>();
  const permitted=new Set<string>();
  if (last && !followUp) missing.add('missing_followup_window');
  if (!profile) missing.add('approved_profile');
  const floor=options.minimumTurnover?.get(ref.target.key);
  if (floor!==undefined && w.turnover<floor) {
    missing.add('low_liquidity');
    checks.add('verify_turnover');
  }
  // Resolve the allowlist with #1693's own descriptor and registry rules.
  // An approved but unrelated selector is never grounds for a price lookup.
  for (const d of profile?.research ?? []) {
    const t=target(ctx.entityId,d,options,profile!.fields);
    const id=d.capability;
    const m=t?.instrument;
    const other=m && reference(options,m.assetId,cutoff);
    if (!t || (m && (!other || other.underlyingId!==ref.underlyingId))) {
      results.push({capability:id,status:'unsupported',evidence:null});
      continue;
    }
    if (other && m) {
      if (!comparable(ref,other)) {
        const closed=m.schedule!=='continuous' && w.close>=m.schedule.from && w.close<m.schedule.until &&
          !m.schedule.sessions.some(s=>s.open<=w.start && w.close<=s.close);
        missing.add(closed?'other_market_closed':'incomparable_instrument');
        results.push({capability:id,status:'unsupported',evidence:null});
        continue;
      }
      instruments.set(id,other);
    }
    const binding=[d.provider,d.selector,t.definition].join('|');
    if (permitted.has(binding)) continue;
    permitted.add(binding);
    const order=d.provider==='sec'?0:m && m.venue!==primary.origin?1:m?3:2;
    capabilities.push({id,order});
  }
  capabilities.sort((a,b)=>a.order-b.order || a.id.localeCompare(b.id));
  for (const {id} of capabilities.slice(3)) results.push({capability:id,status:'limited',evidence:null});
  if (capabilities.length) results.push(...await research({
    mode:'investigation',entityId:ctx.entityId,cutoff,historical,market:ctx.quotes,
    capabilities:capabilities.slice(0,3).map(c=>c.id),
  }));
  for (const result of results) {
    if (!result.evidence) {
      missing.add(result.diagnostic ?? result.status);
      if (result.status!=='unsupported') checks.add('retry:'+result.capability);
      continue;
    }
    const e=result.evidence;
    const other=instruments.get(result.capability);
    const fact=researchFact(e,other?.target.instrument.venue);
    facts.push(fact);
    if (!other || e.unit!==ref.currency) continue;
    const same=other.target.key===ref.target.key;
    if (same && followUp && subsequent && e.observedAt===followUp.window.close &&
        followUp.window.price!==e.value) {
      subsequent.status=fact.status='disputed';
      contradictions.push([...subsequent.evidenceIds,e.id]);
    }
    if (e.observedAt!==w.close) continue;
    const quote=same ? move : await measure(db,other,w.close,w.duration,cutoff);
    if (!quote) continue;
    const measured=same ? primary : marketFact(quote);
    if (!same) facts.push(measured);
    if (quote.window.price!==e.value) {
      measured.status=fact.status='disputed';
      contradictions.push([...measured.evidenceIds,e.id]);
      continue;
    }
    const check=corroboration(move,quote);
    if (check==='confirmed') origins.add(measured.origin);
    if (check==='disputed') {
      primary.status=measured.status='disputed';
      contradictions.push([...primary.evidenceIds,...measured.evidenceIds]);
    }
  }
  if (!profile?.research.some(d=>d.provider==='sec') && ref.assetClass==='equity') missing.add('filings_unavailable');
  if (contradictions.length) checks.add('resolve_conflicts');
  if (origins.size<2) {
    missing.add('missing_corroboration');
    checks.add('compare_completed_window');
  }
  checks.add('check_primary_notices');
  return {
    kind:'entity' as const,entityId:ctx.entityId,instrument:ref,window:w,
    followUp:followUp && {window:followUp.window,changePct:followUp.changePct},
    facts,contradictions,independentOrigins:[...origins],corroborated:origins.size>=2 && !contradictions.length,
    research:results,untrustedContext:{profile,history:history(ctx.history)},
    missing:[...missing],nextChecks:[...checks],
  };
}
