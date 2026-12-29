import { isDeepStrictEqual } from 'node:util';
import type pg from 'pg';
import { time, type Instrument } from '../../../entity-manager/src/market-evidence/anchors.js';
import type { Reference } from '../breadth/index.js';
import { detectionId, shadowReturn, SHADOW } from '../detection/index.js';
import type { Evidence } from '../priority/candidates.js';
import { cite } from '../store.js';
import { resolveTargets, type Window } from '../windows.js';

export type Registry = {
  registry: readonly Instrument[];
  references: readonly Reference[];
  // Floors in the target's own turnover unit, never a cross-asset USD guess.
  minimumTurnover?: ReadonlyMap<string,number>;
};
export type Measurement = { ref:Reference; window:Window; changePct:number };

export function reference(settings:Registry,assetId:string,cutoff:number) {
  const refs=settings.references.filter(r=>r.target.instrument.assetId===assetId &&
    time(r.verifiedAt) && r.verifiedAt<=cutoff &&
    (r.retiredAt==null || (time(r.retiredAt) && r.retiredAt>cutoff)));
  if (refs.length!==1) return;
  const [ref]=refs;
  const {cohort,instrument:m}=ref.target;
  const [target]=resolveTargets([{cohort,assetId}],[...settings.registry]).targets;
  if (!isDeepStrictEqual(target,ref.target) || !ref.underlyingId.trim() || !ref.assetClass.trim() ||
      !ref.calendar.trim() || m.market!==ref.market || m.currency!==ref.currency ||
      (m.market==='perp' ? ref.representation!=='derivative' : !['native','tokenized'].includes(ref.representation))) return;
  return ref;
}

// Resolve the original immutable window. A quote or a peer aggregate cannot
// substitute for an admitted move. Copy its bar citations before retention.
export async function measure(db:pg.PoolClient,ref:Reference,close:number,duration:1|4,
    cutoff:number):Promise<Measurement|null> {
  const {key,cohort,instrument:{schedule,...identity}}=ref.target;
  const id=[key,duration,close].join('|');
  const saved=await cite(db,id);
  const window:Window=saved?.evidence;
  if (!window || window.id!==id || !isDeepStrictEqual(saved.identity,
      {...identity,cohort,schedule:schedule==='continuous'?'continuous':'session'})) return null;
  const changePct=shadowReturn(ref.target,window,cutoff);
  return changePct===null ? null : {ref,window,changePct};
}

export async function resolve(db:pg.PoolClient,e:Evidence,cutoff:number,settings:Registry) {
  if (e.kind!=='asset') return {reason:'unmapped_wave'} as const;
  const ref=e.assetId && reference(settings,e.assetId,cutoff);
  if (!ref || ref.target.key!==e.instrument) return {reason:'unmapped_instrument'} as const;
  const windowId=[e.instrument,e.duration,e.close].join('|');
  if (e.id!==detectionId(SHADOW,windowId) || e.references[0]!==windowId ||
      e.direction!==(e.changePct>0?'up':'down') || !e.changePct) return {reason:'invalid_observation'} as const;
  const move=await measure(db,ref,e.close,e.duration,cutoff);
  if (!move || move.changePct!==e.changePct || !isDeepStrictEqual(move.window.references,e.references.slice(1)))
    return {reason:'unverified_window'} as const;
  return {move} as const;
}

export function comparable(a:Reference,b:Reference) {
  return a.underlyingId===b.underlyingId && a.assetClass===b.assetClass &&
    a.market===b.market && a.representation===b.representation && a.calendar===b.calendar &&
    a.currency===b.currency && a.target.instrument.baseUnit===b.target.instrument.baseUnit &&
    a.target.instrument.network===b.target.instrument.network &&
    a.target.instrument.contract===b.target.instrument.contract;
}

// Independence is about the upstream market. Different access paths to the
// same venue, or another timestamp, cannot supply a second confirmation.
export function corroboration(a:Measurement,b:Measurement) {
  if (!comparable(a.ref,b.ref) || a.window.start!==b.window.start || a.window.close!==b.window.close ||
      a.window.session!==b.window.session) return 'incomparable';
  if (a.ref.target.instrument.venue===b.ref.target.instrument.venue ||
      a.window.references.some(r=>b.window.references.includes(r))) return 'mirror';
  return Math.sign(a.changePct)===Math.sign(b.changePct) ? 'confirmed' : 'disputed';
}
