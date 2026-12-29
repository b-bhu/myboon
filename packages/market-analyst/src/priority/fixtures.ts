import type { Evidence, Watch } from './candidates.js';

export const hour = Date.parse('2026-12-22T12:00Z');
export function evidence(i:number):Evidence {
  return {id:'obs-'+i,kind:'asset',direction:'up',subject:'subject-'+i,close:hour,duration:1,
    instrument:'perp-'+i,assetId:'asset-'+i,quality:'complete',changePct:5+i,deviationPp:i,
    turnoverMultiple:3,participation:null,references:['ref-'+i]};
}
export function watch(i:number):Watch {
  return {id:'watch-'+i,dueAt:hour,observation:evidence(i),prior:{persistence:2,novel:false,unresolved:true}};
}
export const yes = () => ({choice:'investigate',probabilities:{investigate:0.6,monitor:0.2,suppress:0.1}});
