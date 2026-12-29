import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Decimal from 'decimal.js';
import { detectionId, INPUT_VERSION, type Observation, type Policy, SHADOW, REPLAY } from '../detection/index.js';
import { HOUR, instrumentKey, type Target } from '../windows.js';
import { time } from '../../../entity-manager/src/market-evidence/anchors.js';
import { verified } from '../../../entity-manager/src/market-evidence/providers.js';

type Basis = {
  assetClass: string; representation: 'native' | 'tokenized' | 'derivative';
  market: 'spot' | 'perp'; currency: string; calendar: string;
};
export type Reference = Basis & {
  underlyingId: string; target: Target; verifiedAt: number; retiredAt?: number;
};
export type Cohort = Basis & { id: string; version: string; members: readonly Reference[] };
export type Frame = {
  asOf: number; close: number; duration: 1 | 4; session: number | null; policy: Policy;
};
export type Sample = { observation: Observation; knownAt: number };
type Wave = 'up' | 'down';
type Exclusion = 'ambiguous_reference' | 'unverified' | 'incompatible' | 'no_window' | 'conflicting_windows';
type Member = { underlyingId: string; observation: Observation };
export type GroupingReason = 'no_alert' | 'individual' | 'sparse' | 'opposing' | 'outlier' | 'represented';
export type Constituent = Member & {
  deviationPp: number | null; reason: GroupingReason; investigate: boolean;
};
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
const key=(parts:unknown[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const basis=(m:Basis)=>[m.assetClass,m.representation,m.market,m.currency,m.calendar];
const id=(s:string)=>s.trim().toLowerCase();

function compatible(member:Reference,cohort:Cohort,frame:Frame) {
  const {instrument:m,key:k}=member.target;
  if (!verified(m) || k!==[member.target.cohort,m.assetId,instrumentKey(m),m.baseUnit].join('|')) return 'unverified';
  if (member.target.cohort!==cohort.id || !isDeepStrictEqual(basis(member),basis(cohort)) ||
      m.market!==cohort.market || m.currency!==cohort.currency) return 'incompatible';
  if (m.schedule==='continuous') return frame.session===null ? null : 'incompatible';
  const start=frame.close-frame.duration*HOUR;
  return m.schedule.sessions.some(s=>s.open===frame.session && start>=s.open && frame.close<=s.close &&
    (frame.close-s.open)%HOUR===0) ? null : 'incompatible';
}

// A complete return needs no alert or anomaly baseline to count toward breadth.
// Missing or stale prices never become flat observations.
function matches(o:Observation, member:Reference, f:Frame) {
  return o.windowId===[member.target.key,f.duration,f.close].join('|') && o.instrument===member.target.key && o.assetId===member.target.instrument.assetId &&
    o.cohort===member.target.cohort && o.inputVersion===INPUT_VERSION && o.policy===f.policy &&
    o.unit===member.target.instrument.baseUnit && o.close===f.close && o.duration===f.duration &&
    o.start===f.close-f.duration*HOUR && o.session===f.session &&
    o.index===(f.session===null ? 0 : (f.close-f.session)/HOUR-1) &&
    typeof o.signedPct==='number' && Number.isFinite(o.signedPct) && o.signedPct>-100 &&
    o.direction===(o.signedPct===0?'flat':o.signedPct>0?'up':'down') &&
    o.id===detectionId(o.policy,o.windowId) &&
    Array.isArray(o.references) && o.references.length===12*f.duration &&
    o.references.every(x=>typeof x==='string' && x.trim()) &&
    new Set(o.references.map(x=>x.trim())).size===o.references.length &&
    ['qualified','below_move','below_turnover','insufficient_history','daily_repeat'].includes(o.reason);
}

export function breadth(cohort:Cohort, frame:Frame, samples:readonly Sample[]) {
  if (!time(frame.close) || !time(frame.asOf) || frame.asOf<frame.close || ![1,4].includes(frame.duration) ||
      ![SHADOW,REPLAY].includes(frame.policy) || (frame.session===null ? frame.close%HOUR!==0 : !time(frame.session)) ||
      ![cohort.id,cohort.version,...basis(cohort)].every(v=>typeof v==='string' && v.trim()))
    throw Error('Invalid breadth snapshot');
  const refs=new Map<string,Map<string,Reference>>();
  const used=new Map<string,Set<string>>();
  const claims=(m:Reference)=> {
    const instrument=m.target.instrument;
    // Contract metadata can describe two tokens backed by one price series.
    // A repeated feed cannot stand in for independent market participation.
    return [id(instrument.assetId),instrumentKey(instrument),[instrument.provider,instrument.instrumentId].join('|')];
  };
  for (const m of cohort.members) {
    if (!time(m.verifiedAt) || m.verifiedAt>frame.asOf || (m.retiredAt!=null && m.retiredAt<=frame.asOf)) continue;
    const uid=id(m.underlyingId);
    if (!uid) throw Error('Missing underlying');
    const bucket=refs.get(uid) ?? new Map<string,Reference>();
    const refKey=JSON.stringify([m.target.key,...basis(m)]);
    const prev=bucket.get(refKey);
    if (prev && !isDeepStrictEqual(prev.target,m.target)) bucket.set(refKey+'-conflict',m);
    else bucket.set(refKey,m);
    refs.set(uid,bucket);
    for (const k of claims(m)) {
      const ids=used.get(k) ?? new Set<string>();
      ids.add(uid);
      used.set(k,ids);
    }
  }
  const readings=new Map<string,Observation[]>();
  for (const {observation:o,knownAt} of samples) {
    if (!time(knownAt) || knownAt<o.close || knownAt>frame.asOf) continue;
    const group=readings.get(o.instrument) ?? [];
    group.push(o);
    readings.set(o.instrument,group);
  }
  const excluded:{underlyingId:string;reason:Exclusion}[]=[];
  const members:Member[]=[];
  const membership:string[][]=[];
  for (const uid of [...refs.keys()].sort(compare)) {
    const candidates=[...refs.get(uid)!.values()];
    const m=candidates[0];
    const k=m.target.key;
    membership.push([uid,...candidates.map(x=>x.target.key).sort(compare)]);
    const invalid=candidates.length!==1 || claims(m).some(c=>used.get(c)!.size!==1) ? 'ambiguous_reference' : compatible(m,cohort,frame);
    if (invalid) { excluded.push({underlyingId:uid,reason:invalid}); continue; }
    const observations=(readings.get(k) ?? []).filter(o=>matches(o,m,frame));
    if (!observations.length) { excluded.push({underlyingId:uid,reason:'no_window'}); continue; }
    if (observations.some(o=>!isDeepStrictEqual(o,observations[0]))) {
      excluded.push({underlyingId:uid,reason:'conflicting_windows'}); continue;
    }
    members.push({underlyingId:uid,observation:observations[0]});
  }

  const expected=refs.size, usable=members.length;
  const available=usable>=10 && usable*5>=expected*4;
  const moves=members.map(m=>m.observation.signedPct!).sort((a,b)=>a-b);
  const up=moves.filter(n=>n>=3).length, down=moves.filter(n=>n<=-3).length;
  const median=available ? new Decimal(moves[Math.floor((usable-1)/2)]).plus(moves[Math.floor(usable/2)]).div(2) : null;
  const direction:Wave|null=!available ? null : up*5>=usable*3 ? 'up' : down*5>=usable*3 ? 'down' : null;
  const membershipId=key(['breadth-v1',cohort.id,cohort.version,...basis(cohort),membership]);
  const group=direction ? {
    id:key([membershipId,frame.policy,frame.duration,frame.close,frame.session,direction]),
    direction, numerator:direction==='up' ? up : down, denominator:usable,
    medianPct:median!.toNumber(), observationIds:members.map(m=>m.observation.id),
  } : null;
  const observations:Constituent[]=members.map(member=>{
    const o=member.observation;
    const deviation=median===null ? null : new Decimal(o.signedPct!).minus(median);
    const reason:GroupingReason=o.reason!=='qualified' ? 'no_alert'
      : !available ? 'sparse' : !group ? 'individual'
      : o.direction!==group.direction ? 'opposing'
      : deviation!.abs().gte(3) ? 'outlier' : 'represented';
    return {...member,reason,deviationPp:deviation?.toNumber() ?? null,
      investigate:reason!=='no_alert' && reason!=='represented'};
  });
  return { frame, membershipId, expected, usable, excluded, available, up, down,
    medianPct:median?.toNumber() ?? null, group, observations };
}

export type Breadth = ReturnType<typeof breadth>;
