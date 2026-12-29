import type { Jev, JevAnswer } from '../../../entity-manager/src/clients.js';
import { compare, strength, type Candidate } from './candidates.js';

const choices=['investigate','monitor','suppress'] as const;
type Choice=typeof choices[number];
export type Trace = { choice:Choice; raw:Record<string,number>; score:number; reason:'model' } |
  { choice:'monitor'; raw:null; score:null; reason:'transient'|'malformed'|'expired'|'interrupted' };
export type Outcome = {
  candidate:Candidate; choice:Choice; reason:Trace['reason']|'capacity'; score:number|null; slot:number|null;
};

const question='Is this completed move worth investigation now, continued monitoring, or suppression? '+
  'Judge measured impact, participation, persistence, novelty and outstanding questions. '+
  'A wave represents its constituents. Do not favor familiar assets or infer causes from co-movement.';

export function monitor(reason:Exclude<Trace['reason'],'model'>):Trace {
  return {choice:'monitor',raw:null,score:null,reason};
}
function parse(answer:JevAnswer):Trace {
  const p=answer?.probabilities;
  if (!p || Array.isArray(p) || Object.keys(p).length!==3 || !choices.some(c=>c===answer.choice) ||
      !choices.every(c=>Number.isFinite(p[c]) && p[c]>=0 && p[c]<=1) || p[answer.choice]<=0)
    return monitor('malformed');
  const total=choices.reduce((sum,c)=>sum+p[c],0);
  if (!(total>0)) return monitor('malformed');
  return { choice:answer.choice as Choice, raw:{...p}, score:p.investigate/total, reason:'model' };
}

export async function decide(c:Candidate,jev:Jev,timeout:number):Promise<Trace> {
  if (timeout<=0) return monitor('expired');
  let timer:NodeJS.Timeout|undefined;
  try {
    // Explicit projection, never a spread of upstream editorial fields.
    const describe=(e:Candidate['representative'])=>({
      kind:e.kind,direction:e.direction,close:e.close,duration:e.duration,quality:e.quality,
      signedPct:e.changePct,deviationPp:e.deviationPp,turnoverMultiple:e.turnoverMultiple,
      participation:e.participation,
    });
    const state={asOf:c.hour,representative:describe(c.representative),evidence:c.evidence.map(describe),
      persistence:c.prior.persistence,novel:c.prior.novel,unresolvedWatch:c.prior.unresolved};
    const value=await Promise.race([jev(state,question,[...choices]),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timeout')),timeout);
    })]);
    return parse(value);
  } catch (error) {
    // The shared client rejects malformed provider responses before returning.
    const text=error instanceof Error ? error.message : '';
    return monitor(/^jev (?:model mismatch|pick\.)|^jev HTTP 4(?!08|29)/.test(text) ||
      error instanceof SyntaxError ? 'malformed' : 'transient');
  } finally { clearTimeout(timer); }
}

export function allocate(input:readonly {candidate:Candidate;vote:Trace}[],capacity:number):Outcome[] {
  if(!Number.isInteger(capacity) || capacity<0 || capacity>5) throw Error('Invalid hourly capacity');
  const sorted=[...input].sort((a,b)=>{
    const left=a.candidate.representative,right=b.candidate.representative;
    return Number(b.vote.choice==='investigate')-Number(a.vote.choice==='investigate') ||
      (b.vote.score ?? -1)-(a.vote.score ?? -1) || strength(right)-strength(left) ||
      left.close-right.close || compare(left.id,right.id) || compare(a.candidate.key,b.candidate.key);
  });
  let reserved=0;
  return sorted.map(({candidate,vote})=>{
    const requested=vote.choice==='investigate';
    const overflow=requested && reserved>=capacity;
    return {candidate,choice:overflow?'monitor':vote.choice,score:vote.score,
      reason:overflow?'capacity':vote.reason,slot:requested && !overflow ? ++reserved : null};
  });
}
