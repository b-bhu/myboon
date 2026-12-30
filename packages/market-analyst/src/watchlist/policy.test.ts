import { expect, it } from 'vitest';
import { detectionId, SHADOW } from '../detection/index.js';
import { VERSION } from '../investigation/index.js';
import { POLICY } from '../priority/candidates.js';
import { hour } from '../priority/fixtures.js';
import { DAY, HOUR, MINUTE, instrumentKey, resolveTargets, type Window } from '../windows.js';
import { evaluate, nextDue, type Resolved } from './policy.js';

const assetId='30000000-0000-4000-8000-000000000001';
const entityId='40000000-0000-4000-8000-000000000001';
const [target]=resolveTargets([{cohort:'futures',assetId}],[{
  assetId,venue:'hyperliquid',provider:'hyperliquid',market:'perp',currency:'USD',
  baseUnit:'BASE',kind:'crypto',instrumentId:'EXAMPLE',verified:true,schedule:'continuous',
}]).targets;
const first=hour+MINUTE;
const bar=(close:number,open:number,price:number):Window=>({
  id:[target.key,1,close].join('|'),close,start:close-HOUR,index:0,session:null,duration:1,
  open,price,turnover:24,unit:'BASE',retrievedAt:close+MINUTE,historical:false,
  references:Array.from({length:12},(_,i)=>close+'-'+i),
});
const original=bar(hour,100,90);
const observationId=detectionId(SHADOW,original.id);
const follow=bar(hour+HOUR,90,90);
const proof={windowId:follow.id,baselineIds:Array.from({length:10},(_,n)=>String(n)),
  expected:12,turnoverMultiple:1,meanTurnover:24};
const report:Resolved={
  kind:'entity',hour:hour+HOUR,cutoff:first+HOUR,firstCutoff:first,investigationId:'inv',version:2,
  policy:VERSION,priorityPolicy:POLICY,entityId,observationId,observationIds:[observationId],
  candidateKey:'key',historical:true,catalyst:'unknown',
  benchmark:{asOf:first,membershipId:'cohort',available:true,usable:10,expected:12,moving:10,
    thresholdPct:4,meanTurnover:24},
  observation:{kind:'asset',id:observationId,subject:entityId,assetId,instrument:target.key,close:hour,
    duration:1,direction:'down',quality:'complete',changePct:-10,deviationPp:4,participation:null,
    turnoverMultiple:1,references:[original.id,...original.references]},
  instrument:{target,assetClass:'token',market:'perp',representation:'derivative',currency:'USD',
    calendar:'continuous',underlyingId:'example',verifiedAt:hour-DAY},
  window:original,followUp:{window:follow,changePct:0},facts:[original,follow].map(w=>({
    status:'supported',definition:'market.change',origin:'hyperliquid',instrument:instrumentKey(target.instrument),
    period:w.start+'/'+w.close,unit:'%',value:w===original?-10:0,observedAt:w.close,publishedAt:w.close,
    availableAt:w.retrievedAt,references:w.references,evidenceIds:[w.id],
  })),contradictions:[],corroborated:false,independentOrigins:['hyperliquid'],research:[],
  untrustedContext:{profile:null,history:[]},missing:['missing_corroboration'],nextChecks:[],
};

it('anchors every checkpoint to the original detection even when a trigger arrives early',()=>{
  expect(nextDue(first,first)).toBe(hour+HOUR);
  expect(nextDue(first,hour+HOUR)).toBe(first+4*HOUR);
  expect(nextDue(first,hour+3*HOUR)).toBe(first+4*HOUR);
  expect(nextDue(first,first+4*HOUR)).toBe(hour+DAY);
  expect(nextDue(first,hour+DAY)).toBe(first+DAY);
  expect(nextDue(hour,hour+4*HOUR)).toBe(hour+23*HOUR);
  expect(nextDue(hour,hour+23*HOUR)).toBe(hour+DAY);
  expect(nextDue(first,first+DAY)).toBe(first+DAY);
});

it('a flat second hour can sustain a drop but the original breadth cannot prove fresh participation',()=>{
  expect(evaluate(report)).toMatchObject({decision:'monitor',reason:'participation'});
  expect(evaluate(report,{...proof,windowId:original.id})).toMatchObject({decision:'monitor'});
  expect(evaluate(report,{...proof,turnoverMultiple:0.99})).toMatchObject({decision:'monitor'});
  expect(evaluate(report,proof)).toEqual({decision:'publish',reason:'persistent'});
  expect(evaluate({...report,contradictions:[['a','b']]},proof)).toMatchObject({decision:'monitor'});
  expect(evaluate({...report,research:[{status:'timeout',capability:'quote',evidence:null}]},proof))
    .toMatchObject({decision:'monitor',reason:'timeout'});
  expect(evaluate({...report,cutoff:follow.close},proof)).toMatchObject({decision:'monitor'});
});

it('dismisses reversals and small residuals while detecting an invalid identity',()=>{
  for (const [price,reason] of [[100,'reversed'],[103,'reversed'],[99,'ordinary']] as const) {
    const window=bar(follow.close,90,price);
    const changePct=(price-90)*100/90;
    expect(evaluate({...report,followUp:{window,changePct},
      facts:[report.facts[0],{...report.facts[1],value:changePct}]},proof)).toEqual({decision:'dismiss',reason});
  }
  expect(evaluate({...report,entityId:'other'},proof)).toEqual({decision:'dismiss',reason:'invalid_observation'});
});
