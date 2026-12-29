import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Breadth } from '../breadth/index.js';
import { HOUR } from '../windows.js';
import { time } from '../../../entity-manager/src/market-evidence/anchors.js';

export const POLICY='shadow-priority-v1';
type Trend='up'|'down';
export type Evidence = {
  id:string; kind:'wave'|'asset'; direction:Trend; close:number; duration:1|4;
  subject:string; assetId:string|null; instrument:string|null; quality:'complete'|'partial';
  changePct:number; deviationPp:number|null; turnoverMultiple:number|null;
  participation:{ moving:number; usable:number; expected:number }|null; references:string[];
};
export type Prior = { persistence:number; novel:boolean; unresolved:boolean };
export type Watch = { id:string; dueAt:number; observation:Evidence; prior:Prior };
// Retained for the investigation only. Jev receives its existing explicit projection.
export type Benchmark = {
  asOf:number; membershipId:string; usable:number; expected:number; moving:number;
  available:boolean; meanTurnover:number; thresholdPct:number;
};
export type Candidate = {
  benchmark?:Benchmark; availableAt:number;
  key:string; hour:number; representative:Evidence; evidence:Evidence[]; watchIds:string[]; prior:Prior;
};
export const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
export const strength=(e:Evidence)=>e.deviationPp===null ? -1 : Math.abs(e.deviationPp);

export function fromBreadth(b:Breadth, entityFor:(asset:string)=>string|null) {
  const {frame,group,observations}=b;
  if (frame.policy!=='rolling-shadow-v1') return [];
  const result:Evidence[]=[];
  if (group && observations.every(r=>!r.observation.historical)) result.push({
    id:group.id, kind:'wave', direction:group.direction, close:frame.close, duration:frame.duration,
    subject:b.membershipId, assetId:null, instrument:null,quality:b.usable===b.expected?'complete':'partial',
    changePct:group.medianPct, deviationPp:null, turnoverMultiple:null,
    participation:{moving:group.numerator,usable:b.usable,expected:b.expected}, references:group.observationIds,
  });
  for (const r of observations) {
    const o=r.observation;
    if (!r.investigate || o.reason!=='qualified' || o.historical || !o.metrics ||
        o.quality==='insufficient' || o.direction===null || o.direction==='flat') continue;
    result.push({ id:o.id, kind:'asset', direction:o.direction, close:o.close,duration:o.duration,
      subject:entityFor(o.assetId) ?? 'asset/'+o.assetId, assetId:o.assetId,instrument:o.instrument,
      quality:o.quality,changePct:o.metrics.signedPct,deviationPp:r.deviationPp,
      turnoverMultiple:o.metrics.turnoverMultiple,participation:null,references:[o.windowId,...o.references] });
  }
  return result;
}

// The caller supplies one frozen batch for the UTC hour. A watch may be
// older, but cannot enter the queue before its scheduled reassessment.
export function candidates(hour:number, batches:readonly Breadth[], entityFor:(asset:string)=>string|null,
    prior:ReadonlyMap<string,Prior>=new Map(), due:readonly Watch[]=[]) {
  if (!time(hour) || hour%HOUR) throw Error('Invalid priority hour');
  const groups=new Map<string,Candidate>();
  const unique=new Map<string,Evidence>();
  // Freeze every contributing frame, including duplicate durations and
  // sparse observations folded into a wave. Keep Jev's projection unchanged.
  const availability=new Map<string,number>();
  function contributed(id:string,asOf:number) {
    availability.set(id,Math.max(availability.get(id) ?? hour,asOf));
  }
  const pending:{e:Evidence;p?:Prior;watchId?:string}[]=[];
  function include(e:Evidence,p?:Prior,watchId?:string) {
    if (!e.id || !e.subject || !time(e.close) || e.close>hour || (!watchId && e.close<=hour-HOUR) ||
        ![1,4].includes(e.duration) || !['up','down'].includes(e.direction) ||
        !Number.isFinite(e.changePct) || (e.deviationPp!==null && !Number.isFinite(e.deviationPp)) ||
        !e.references.length || e.references.some(x=>!x.trim())) return;
    pending.push({e,p,watchId});
  }
  // Sweep by start time. A watch can be due at the same instant as an
  // unrelated move in the same direction, even a day later.
  const spans=new Map<string,{start:number;end:number}>();
  const start=(e:Evidence)=>e.close-e.duration*HOUR;
  function collect({e,p,watchId}:typeof pending[number]) {
    const old=unique.get(e.id);
    if (old && !isDeepStrictEqual(old,e)) throw Error('Conflicting observation identity');
    unique.set(e.id,e);
    const subject=JSON.stringify([POLICY,hour,e.kind,e.subject,e.direction]);
    const prev=spans.get(subject);
    const span=prev && start(e)<prev.end ? prev : {start:start(e),end:e.close};
    span.end=Math.max(span.end,e.close);
    spans.set(subject,span);
    const key=createHash('sha256').update(JSON.stringify([subject,span.start])).digest('hex');
    const entry:Candidate=groups.get(key) ?? {key,hour,availableAt:hour,representative:e,evidence:[],watchIds:[],
      prior:{persistence:0,novel:true,unresolved:false}};
    entry.availableAt=Math.max(entry.availableAt,availability.get(e.id) ?? hour);
    if (!old) entry.evidence.push(e);
    if (watchId && !entry.watchIds.includes(watchId)) entry.watchIds.push(watchId);
    if (p) {
      if (Number.isSafeInteger(p.persistence)) entry.prior.persistence=Math.max(entry.prior.persistence,p.persistence);
      entry.prior.novel &&= p.novel===true;
      entry.prior.unresolved ||= p.unresolved===true;
    }
    entry.prior.unresolved ||= !!watchId;
    groups.set(key,entry);
  }
  // A sparse second duration must not turn the same wave into N requests.
  // Index the actual participating instruments first so input order cannot
  // change the result. Different cohorts, opposing moves and exceptions survive.
  const memberKey=(b:Breadth,e:Evidence)=>JSON.stringify([
    b.membershipId,b.frame.session,e.close,e.direction,e.instrument,e.assetId,
  ]);
  const covered=new Map<string,Evidence>();
  const extra=new Map<string,Set<string>>();
  const waves:Evidence[]=[];
  const individual:{b:Breadth;e:Evidence}[]=[];
  const benchmarks=new Map<string,Benchmark>();
  for(const b of batches) {
    const byId=new Map(b.observations.map(r=>[r.observation.id,r]));
    for (const e of fromBreadth(b,entityFor)) {
      contributed(e.id,b.frame.asOf);
      if(e.kind==='asset') {
        const {reason,observation}=byId.get(e.id)!;
        const {meanTurnover,thresholdPct}=observation.metrics!;
        if ((benchmarks.get(e.id)?.asOf ?? Infinity)>b.frame.asOf) benchmarks.set(e.id,{
          asOf:b.frame.asOf,membershipId:b.membershipId,available:b.available,usable:b.usable,expected:b.expected,
          moving:e.direction==='up'?b.up:b.down,meanTurnover,thresholdPct,
        });
        if(reason==='outlier' || reason==='opposing' || strength(e)>=3) include(e,prior.get(e.id));
        else individual.push({b,e});
        continue;
      }
      waves.push(e);
      for (const {observation:o} of b.observations) {
        if(o.direction!==e.direction || o.signedPct==null || Math.abs(o.signedPct)<3) continue;
        const k=memberKey(b,{...e,instrument:o.instrument,assetId:o.assetId});
        const prev=covered.get(k);
        if(!prev || compare(e.id,prev.id)<0) covered.set(k,e);
      }
    }
  }
  for(const {b,e} of individual) {
    const wave=covered.get(memberKey(b,e));
    if(!wave) include(e,prior.get(e.id));
    else {
      contributed(wave.id,b.frame.asOf);
      const refs=extra.get(wave.id) ?? new Set<string>();
      refs.add(e.id);
      for(const ref of e.references) refs.add(ref);
      extra.set(wave.id,refs);
    }
  }
  for(const wave of waves) {
    const refs=extra.get(wave.id);
    include(refs ? {...wave,references:[...new Set([...wave.references,...refs])].sort(compare)} : wave,prior.get(wave.id));
  }
  for(const w of due) if(w.id && time(w.dueAt) && w.dueAt<=hour) include(w.observation,w.prior,w.id);
  pending.sort((a,b)=>start(a.e)-start(b.e) || compare(a.e.id,b.e.id)).forEach(collect);
  for(const c of groups.values()) {
    c.evidence.sort((a,b)=>strength(b)-strength(a) || a.close-b.close || compare(a.id,b.id));
    c.watchIds.sort(compare);
    c.representative=c.evidence[0];
    const benchmark=benchmarks.get(c.representative.id);
    if (benchmark) c.benchmark=benchmark;
  }
  return [...groups.values()].sort((a,b)=>compare(a.key,b.key));
}
