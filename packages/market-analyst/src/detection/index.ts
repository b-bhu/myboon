import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import Decimal from 'decimal.js';
import { positive, time } from '../../../entity-manager/src/market-evidence/anchors.js';
import { verified } from '../../../entity-manager/src/market-evidence/providers.js';
import { DAY, HOUR, instrumentKey, type Target, type Window } from '../windows.js';

export const REPLAY = 'december-replay-v1';
export const SHADOW = 'rolling-shadow-v1';
export type Policy = typeof REPLAY | typeof SHADOW;
export const INPUT_VERSION = 'market-windows-v1';
export function detectionId(policy:Policy, windowId:string) {
  return createHash('sha256').update(JSON.stringify([INPUT_VERSION,policy,windowId])).digest('hex');
}
type Reason = 'qualified' | 'below_move' | 'below_turnover' | 'insufficient_history'
  | 'invalid_window' | 'unsupported_calendar' | 'daily_repeat' | 'ambiguous_input';
type Comparison = { signedPct: number; absolutePct: number; typicalPct: number; meanTurnover: number;
  turnoverMultiple: number; thresholdPct: number };
export type Observation = {
  id: string; windowId: string; instrument: string; assetId: string; cohort: string;
  policy: Policy; inputVersion: typeof INPUT_VERSION; start: number; close: number; duration: 1 | 4;
  session: number | null; index: number; unit: string; historical: boolean;
  direction: 'up' | 'down' | 'flat' | null; signedPct: number | null;
  baseline: { expected: number; samples: number; ids: string[] };
  quality: 'complete' | 'partial' | 'insufficient'; reason: Reason;
  metrics: Comparison | null; references: string[];
};

const dayStart = (t:number)=>Math.floor(t/DAY)*DAY;
// Feed quotes are decimal values. Binary subtraction can put 0.01 to
// 0.0104 just below the 4% gate. Never round the inputs to display precision.
const Exact = Decimal.clone({ precision: 64 });
const change = (w:Window)=>new Exact(w.price).minus(w.open).times(100).div(w.open);
// Compare exact decimal price ratios before dividing. Even a long decimal
// approximation of 1/6 times three can exceed the exact 1/2 threshold.
type Ratio = { n: Decimal; d: Decimal };
function ratio(w: Window): Ratio {
  return {n: new Exact(w.price).minus(w.open).abs(), d: new Exact(w.open)};
}
function compare(a: Ratio,b: Ratio) { return a.n.times(b.d).cmp(b.n.times(a.d)); }
function validSlot(target:Target,w:Window) {
  const schedule=target.instrument.schedule;
  if (schedule==='continuous') return w.session===null && w.index===0 && w.close%HOUR===0;
  if (w.session===null || w.close>schedule.until || w.start<schedule.from) return false;
  return schedule.sessions.some(s=>s.open===w.session && s.open<=w.start && w.close<=s.close &&
    Number.isSafeInteger(w.index) && s.open+(w.index+1)*HOUR===w.close);
}
function valid(target:Target,w:Window) {
  return (w.duration===1 || w.duration===4) && time(w.start) && w.start+w.duration*HOUR===w.close &&
    w.id===[target.key,w.duration,w.close].join('|') && w.unit===target.instrument.baseUnit &&
    positive(w.open) && positive(w.price) && positive(w.turnover) && Number.isFinite(change(w).toNumber()) &&
    w.retrievedAt>=w.close && typeof w.historical==='boolean' &&
    Array.isArray(w.references) && w.references.length===12*w.duration &&
    new Set(w.references).size===w.references.length && w.references.every(s=>typeof s==='string' && !!s.trim());
}

/** Verify a saved shadow citation with the same calendar, decimal and input rules as detection. */
export function shadowReturn(target:Target,w:Window,cutoff:number):number|null {
  if (!valid(target,w) || !validSlot(target,w) || w.historical || !time(w.retrievedAt) ||
      w.retrievedAt>cutoff) return null;
  return change(w).toNumber();
}

// Fixed non-overlapping slots. A gap cannot pull in a different time of day,
// an overlapping return or a sample that was first known after the observation.
function slots(target:Target,w:Window,policy:Policy) {
  // A 00:00 close belongs to that UTC day. Reserve its whole interval
  // once for all candidates, so nothing overlaps it or changes intraday.
  const fence=policy===SHADOW ? w.start : dayStart(w.close)-w.duration*HOUR;
  const schedule=target.instrument.schedule;
  if (schedule==='continuous') {
    const step=w.duration*HOUR;
    const end=policy===SHADOW ? fence : Math.floor(fence/step)*step;
    const start=(policy===SHADOW ? w.start : dayStart(w.close))-14*DAY;
    const result:number[]=[];
    for(let close=end;close-step>=start;close-=step) result.push(close);
    return result;
  }
  return schedule.sessions.filter(s=>s.open<w.session! && s.open+(w.index+1)*HOUR<=Math.min(s.close,fence) &&
      (policy===SHADOW || s.open >= dayStart(w.close)-14*DAY))
    .map(s=>s.open+(w.index+1)*HOUR).slice(-14);
}

export function median(values:number[]) {
  if (!values.length) throw Error('Cannot compare an empty sample');
  const a=values.slice().sort((x,y)=>x-y);
  const i=Math.floor(a.length/2);
  return a.length%2 ? a[i] : a[i-1]/2+a[i]/2;
}

function comparison(w: Window, prior: Window[], moves: Map<string,Ratio>) {
  const values = prior.map(p=>moves.get(p.id)!).sort(compare);
  const a = values[Math.floor((values.length-1)/2)];
  const b = values[Math.floor(values.length/2)];
  const medianN = a.n.times(b.d).plus(b.n.times(a.d));
  const medianD = a.d.times(b.d).times(2);
  const typical = medianN.times(100).div(medianD);
  const total = prior.reduce((s,p)=>s.plus(p.turnover),new Exact(0));
  const mean = total.div(prior.length);
  const signed = change(w);
  const absolute = signed.abs();
  const turnover = new Exact(w.turnover).div(mean);
  const threshold = Exact.max(4,typical.times(3));
  const metrics: Comparison = {signedPct:signed.toNumber(),absolutePct:absolute.toNumber(),
    typicalPct:typical.toNumber(),meanTurnover:mean.toNumber(),
    turnoverMultiple:turnover.toNumber(),thresholdPct:threshold.toNumber()};
  if (!Object.values(metrics).every(Number.isFinite)) return null;
  const current = ratio(w);
  return { metrics,
    meetsMove:current.n.times(100).gte(current.d.times(4)) &&
      current.n.times(medianD).gte(medianN.times(3).times(current.d)),
    meetsTurnover:new Exact(w.turnover).times(prior.length).gte(total.times(2)) ||
      current.n.times(100).gte(current.d.times(8)) };
}

// Evaluate one verified instrument/cohort. Pass all windows through the day
// being replayed so its first qualifying close is known. No live clock reads.
export function detect(target:Target, windows:readonly Window[], asOf:number, policy:Policy=SHADOW): Observation[] {
  if (!time(asOf) || (policy!==REPLAY && policy!==SHADOW)) throw Error('Invalid detection settings');
  const m=target.instrument;
  const usable=verified(m) && target.key===[target.cohort,m.assetId,instrumentKey(m),m.baseUnit].join('|');
  const prefix=target.key+'|';
  const ordered=windows.filter(w=>w && typeof w.id==='string' && w.id.startsWith(prefix) &&
      time(w.close) && time(w.retrievedAt) && w.close<=asOf && w.retrievedAt<=asOf)
    .sort((a,b)=>a.close-b.close || a.duration-b.duration || a.retrievedAt-b.retrievedAt);
  const first=new Map<string,Window>();
  const conflicts=new Set<string>();
  for (const w of ordered) {
    const prev=first.get(w.id);
    if (!prev) first.set(w.id,w);
    else if (prev.retrievedAt===w.retrievedAt && !isDeepStrictEqual(prev,w)) conflicts.add(w.id);
  }

  const history = new Map<string,Window>();
  const moves = new Map<string,Ratio>();
  const seen = new Set<number>();
  const observations:Observation[]=[];
  for (const w of first.values()) {
    const prior:Window[]=[];
    let expected=0;
    let reason:Reason='insufficient_history';
    let metrics:Comparison|null=null;
    let signedPct:number|null=null;
    if(conflicts.has(w.id)) reason='ambiguous_input';
    else if (!valid(target,w)) reason='invalid_window';
    else if (!usable || !validSlot(target,w)) reason='unsupported_calendar';
    else {
      signedPct=change(w).toNumber();
      const times=slots(target,w,policy);
      expected=w.session!==null && policy===SHADOW ? 14 : times.length;
      for (const close of times) {
        const earlier=history.get([target.key,w.duration,close].join('|'));
        if (earlier && earlier.retrievedAt<=(policy===REPLAY ? dayStart(w.close) : w.retrievedAt) && earlier.index===w.index) prior.push(earlier);
      }
      const enough = prior.length>0 && (policy===REPLAY || (prior.length>=10 && prior.length*5>=expected*4));
      const checked = enough ? comparison(w,prior,moves) : null;
      if (checked) {
        metrics=checked.metrics;
        const day=dayStart(w.close);
        if (!checked.meetsMove) reason='below_move';
        else if (!checked.meetsTurnover) reason='below_turnover';
        else if (policy===REPLAY && seen.has(day)) reason='daily_repeat';
        else {
          reason='qualified';
          if (policy===REPLAY) seen.add(day);
        }
      }
      history.set(w.id,w);
      moves.set(w.id,ratio(w));
    }
    const ids=prior.map(p=>p.id);
    const id=detectionId(policy,w.id);
    observations.push({id,windowId:w.id,instrument:target.key,assetId:m.assetId,cohort:target.cohort,
      policy,inputVersion:INPUT_VERSION,start:w.start,close:w.close,duration:w.duration,
      session:w.session,index:w.index,unit:w.unit,historical:w.historical,
      direction:signedPct===null ? null : signedPct===0 ? 'flat' : signedPct>0 ? 'up' : 'down',
      signedPct,baseline:{expected,samples:ids.length,ids},reason,metrics,
      quality:metrics ? (ids.length===expected ? 'complete':'partial') : 'insufficient',
      references:signedPct===null ? [] : [...w.references]});
  }
  return observations;
}
