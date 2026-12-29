import Decimal from 'decimal.js';
import { isEntityId } from '../../../entity-manager/src/profile.js';
import { verified } from '../../../entity-manager/src/market-evidence/providers.js';
import { detectionId, shadowReturn, SHADOW } from '../detection/index.js';
import { VERSION, type Report } from '../investigation/index.js';
import { DAY, expected, HOUR, instrumentKey, type Window } from '../windows.js';

export const POLICY='market-watch-v1';
export type Decision='publish'|'monitor'|'dismiss';
export type Finding={decision:Decision;reason:string};
export type Resolved=Extract<Report,{kind:'entity'}>;
export type Participation={
  windowId:string; baselineIds:string[]; expected:number; turnoverMultiple:number; meanTurnover:number;
};
const monitor=(reason:string):Finding=>({decision:'monitor',reason});
const dismiss=(reason:string):Finding=>({decision:'dismiss',reason});
const publish=(reason:string):Finding=>({decision:'publish',reason});

// Schedule the last UTC close strictly before the immutable deadline. A
// close exactly at expiry gives a real worker no time to collect or assess.
export const finalClose=(expiresAt:number)=>Math.floor((expiresAt-1)/HOUR)*HOUR;
export function nextDue(firstCutoff:number,at:number) {
  const next=(Math.floor(firstCutoff/HOUR)+1)*HOUR;
  if (at<next) return next;
  if (at<firstCutoff+4*HOUR) return firstCutoff+4*HOUR;
  const deadline=firstCutoff+DAY;
  const last=finalClose(deadline);
  return at<last ? last : deadline;
}

function cited(r:Resolved,w:Window) {
  return r.facts.some(f=>f.definition==='market.change' && f.evidenceIds.includes(w.id) &&
    f.instrument===instrumentKey(r.instrument.target.instrument) && f.availableAt<=r.cutoff &&
    f.status==='supported' && f.observedAt===w.close && f.unit==='%');
}

// Keep the original point of reference. A flat second bar can sustain a
// material move, while a large return from the peak may erase it completely.
export function continuation(r:Resolved,w:Window,cutoff:number) {
  const last=expected(r.instrument.target.instrument,cutoff,r.window.close).at(-1);
  if (w.duration!==1 || w.session!==r.window.session || w.close!==last?.close ||
      w.start<r.window.close || shadowReturn(r.instrument.target,w,cutoff)===null) return 'unverified';
  const delta=new Decimal(w.price).minus(r.window.open).times(r.observation.direction==='up'?1:-1);
  if (delta.lte(0)) return 'reversed';
  return delta.times(100).gte(new Decimal(r.window.open).times(r.benchmark?.thresholdPct ?? Infinity))
    ? 'sustained' : 'ordinary';
}

export function evaluate(r:Report,p?:Participation):Finding {
  if (r.kind==='internal') return dismiss(r.reason);
  const {observation:o,window:w,instrument,benchmark:b,followUp}=r;
  const target=instrument.target;
  if (r.policy!==VERSION || !isEntityId(r.entityId) || o.kind!=='asset' || o.instrument!==target.key ||
      !verified(target.instrument) || target.key!==[target.cohort,target.instrument.assetId,
        instrumentKey(target.instrument),target.instrument.baseUnit].join('|') ||
      o.assetId!==target.instrument.assetId || r.observationId!==o.id || detectionId(SHADOW,w.id)!==o.id ||
      (o.subject!==r.entityId && o.subject!=='asset/'+o.assetId) || o.close!==w.close || o.duration!==w.duration ||
      shadowReturn(target,w,r.cutoff)!==o.changePct || (o.changePct>0?'up':'down')!==o.direction ||
      !Number.isFinite(o.turnoverMultiple) || o.turnoverMultiple===null || o.turnoverMultiple<=0)
    return dismiss('invalid_observation');
  if (r.research.some(f=>f.status==='timeout')) return monitor('timeout');
  if (r.contradictions.length || r.facts.some(f=>f.status==='disputed')) return monitor('contradiction');
  if (!cited(r,w)) return dismiss('uncited');
  if (!b || !Number.isFinite(b.thresholdPct) || b.thresholdPct<4 || b.asOf>r.firstCutoff)
    return monitor('missing_baseline');
  const magnitude=Math.abs(o.changePct);
  if (magnitude<b.thresholdPct || (magnitude<8 && o.turnoverMultiple<2)) return dismiss('ordinary');
  if (followUp) {
    if (!cited(r,followUp.window)) return monitor('unverified_followup');
    const kind=continuation(r,followUp.window,r.cutoff);
    if (kind==='unverified') return monitor('unverified_followup');
    if (kind!=='sustained') return dismiss(kind);
  }
  if (r.missing.includes('low_liquidity')) return monitor('low_liquidity');
  if (!b.available || b.usable<10 || b.expected<b.usable || b.usable*5<b.expected*4 ||
      !['complete','partial'].includes(o.quality)) return monitor('coverage');
  const sources=new Set(r.facts.filter(f=>f.definition==='market.change' && f.status==='supported' &&
    f.period===w.start+'/'+w.close && f.observedAt===w.close && f.availableAt<=r.cutoff &&
    f.unit==='%' && typeof f.value==='number' && Math.sign(f.value)===Math.sign(o.changePct) &&
    (f.origin===target.instrument.venue || (f.evidenceIds.length && !f.evidenceIds.includes(w.id) &&
      !f.references.some(ref=>w.references.includes(ref)))) &&
    r.independentOrigins.includes(f.origin)).map(f=>f.origin));
  if (r.corroborated && sources.size>=2) return publish('corroborated');
  if (!followUp) return monitor('awaiting_window');
  // Participation must be observed in the later hour, even for a 4h trigger.
  if (!p || p.windowId!==followUp.window.id || p.baselineIds.length<10 ||
      p.baselineIds.length*5<p.expected*4 || p.meanTurnover<=0 ||
      !Number.isFinite(p.turnoverMultiple) || p.turnoverMultiple<1) return monitor('participation');
  return publish('persistent');
}
