import { createHash } from 'node:crypto';
import { utcCutoff, type EntityProfile } from '../profile.js';
import { HOUR, MINUTE, positive, time, type Instrument } from '../market-evidence/anchors.js';
import { exactMapping, instrumentKey, marketAdapters } from '../market-evidence/providers.js';
import type { Snapshot } from '../market-evidence/capture.js';

export type Capability = EntityProfile['research'][number];
export type Reason = 'unsupported'|'unavailable'|'stale'|'limited'|'timeout';
export type Measurement = {
  entityId:string; binding:string; capability:string; provider:string; selector:string; definition:string;
  period:string; unit:string; value:number|string; observedAt:number; availableAt:number;
  reference:string; instrument?:string;
};
export type Evidence = Measurement & { id:string; version:typeof VERSION };
export type Settings = {
  clock:()=>number; fetchImpl?:typeof fetch; registry?:readonly Instrument[];
  secAgent?:string; proKey?:string;
  // Optional stricter shared provider quota. False denies this attempt.
  reserve?:(provider:string,signal:AbortSignal)=>Promise<boolean>;
};
export type Target = {
  entityId:string; descriptor:Capability; definition:string; instrument?:Instrument;
  period:string; url:string; ttl:number; providerId?:string;
};
export const VERSION='research-v1';
const DAY=24*HOUR;
export const fingerprint=(parts:unknown)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export function cite(m:Measurement):Evidence {
  const id=fingerprint([VERSION,m.entityId,m.binding,m.capability,m.provider,m.selector,m.instrument,m.definition,
    m.period,m.unit,m.value,m.observedAt,m.availableAt,m.reference]);
  return {...m,id,version:VERSION};
}
export function target(entityId:string,d:Capability,options:Settings,fields:EntityProfile['fields'],period?:string):Target|undefined {
  const {selector:s,provider,metric=d.capability}=d;
  if (!d.verified || !/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,119}$/.test(s)) return;
  const base={entityId,descriptor:d,period:'instant'};
  if (provider==='sec' && metric==='filings' && /^\d{10}$/.test(s) && Number(s)>0 &&
      (!fields.cik || fields.cik.value===s) && (!fields.issuer_id || fields.issuer_id.value===s) &&
      (!period || date(period))) return {...base,period:period ?? 'latest',definition:'sec.submissions.accepted',
    url:'https://data.sec.gov/submissions/CIK'+s+'.json',ttl:Infinity};
  if (provider==='llama' && metric==='tvl') return {...base,definition:'llama.protocol.tvl',
    url:'https://api.llama.fi/protocol/'+s,ttl:HOUR,
    providerId:fields.provider_ids ? String(fields.provider_ids.value) : undefined};
  if (provider==='llama_chains' && ['liquidity','tvl'].includes(metric) &&
      (!fields.provider_ids || String(fields.provider_ids.value)===s))
    return {...base,definition:'llama.chain.tvl',period:'day',ttl:DAY,
      url:'https://api.llama.fi/v2/historicalChainTvl/'+s};
  if (!['coingecko','hyperliquid'].includes(provider) ||
      !['price',provider==='coingecko'?'spot':'perp'].includes(metric)) return;
  const matches=options.registry?.filter(i=>i.provider===provider && i.instrumentId===s);
  if (matches?.length!==1) return;
  const instrument=exactMapping(matches[0].assetId,[...options.registry!]);
  if (!instrument || instrument!==matches[0]) return;
  return {...base,definition:provider==='coingecko'?'coingecko.spot':'hyperliquid.perp.close',
    instrument,ttl:5*MINUTE,url:''};
}
function binding(t:Target) {
  const d=t.descriptor,m=t.instrument;
  return fingerprint([VERSION,t.entityId,d.batch_id,d.capability,d.provider,d.selector,t.definition,
    m && [instrumentKey(m),m.assetId,m.baseUnit],t.providerId]);
}
export function cacheKey(t:Target) {
  return fingerprint([binding(t),t.period]);
}
function date(text:unknown):text is string {
  return typeof text==='string' && /^\d{4}-\d\d-\d\d$/.test(text) &&
    time(Date.parse(text)) && new Date(text).toISOString().slice(0,10)===text;
}
function base(t:Target) {
  const {entityId,definition,descriptor:d,period}=t;
  return {entityId,binding:binding(t),definition,period,capability:d.capability,provider:d.provider,selector:d.selector};
}
export function eligible(t:Target,m:Evidence,cutoff:number):boolean {
  return m.version===VERSION && m.binding===binding(t) && cite(m).id===m.id && m.entityId===t.entityId &&
    m.capability===t.descriptor.capability && m.provider===t.descriptor.provider &&
    m.selector===t.descriptor.selector && m.definition===t.definition &&
    (t.period==='latest' || m.period===t.period) &&
    m.instrument===(t.instrument && instrumentKey(t.instrument)) &&
    time(m.observedAt) && time(m.availableAt) && m.observedAt<=m.availableAt && m.availableAt<=cutoff &&
    cutoff-m.observedAt<=t.ttl;
}

export function snapshot(t:Target,rows:readonly Snapshot[],cutoff:number) {
  const m=t.instrument;
  if (!m) return;
  const points:Evidence[]=[];
  for (const s of rows) {
    const a=s.end;
    if (s.entityId!==t.entityId || s.assetId!==m.assetId || !s.instrument ||
        s.instrument.assetId!==m.assetId || s.instrument.baseUnit!==m.baseUnit ||
        instrumentKey(s.instrument)!==instrumentKey(m) || s.cutoff>cutoff ||
        a.status!=='available' || !a.observedAt || !a.retrievedAt || !a.reference ||
        a.price==null || !positive(a.price)) continue;
    const point=cite({...base(t),instrument:instrumentKey(m),unit:m.currency,value:a.price,
      observedAt:a.observedAt,availableAt:a.retrievedAt,reference:a.reference});
    if (eligible(t,point,cutoff)) points.push(point);
  }
  return points.sort((a,b)=>b.observedAt-a.observedAt)[0];
}

type Row=Record<string,unknown>;
const row=(x:unknown):Row=>x && typeof x==='object' && !Array.isArray(x) ? x as Row : {};
const array=(x:unknown):unknown[]=>Array.isArray(x)?x:[];
function filing(t:Target,data:Row,cutoff:number) {
  const cik=t.descriptor.selector;
  if (String(data.cik).padStart(10,'0')!==cik) return;
  const filings=row(row(data.filings).recent);
  const found:Evidence[]=[];
  for (const [i,accession] of array(filings.accessionNumber).entries()) {
    const at=array(filings.acceptanceDateTime)[i],period=array(filings.reportDate)[i];
    const form=array(filings.form)[i];
    const utc=utcCutoff(at);
    if (!utc) continue;
    // Preserve the boundary when projecting a sub-millisecond timestamp into milliseconds.
    const accepted=Date.parse(utc)+Number(!utc.endsWith('000Z'));
    if (!time(accepted) || accepted>cutoff || !date(period) || Date.parse(period)>accepted ||
        (t.period!=='latest' && period!==t.period) || typeof form!=='string' ||
        !/^[A-Z0-9][A-Z0-9 /-]{0,30}$/.test(form) || typeof accession!=='string' ||
        !/^\d{10}-\d{2}-\d{6}$/.test(accession)) continue;
    found.push(cite({...base(t),unit:'form',value:form,period,observedAt:accepted,
      availableAt:accepted,reference:'https://www.sec.gov/Archives/edgar/data/'+Number(cik)+'/'+
      accession.replaceAll('-','')+'/'+accession+'-index.html'}));
  }
  return found.sort((a,b)=>b.availableAt-a.availableAt || b.reference.localeCompare(a.reference))[0];
}

// Only server-constructed URLs leave this module. Redirects are disabled even
// across two allowed origins. One fetch, including response body, per selection.
export async function read(t:Target,cutoff:number,o:Settings,signal:AbortSignal,
    limited:(ms:number)=>void):Promise<Evidence|undefined> {
  const request:typeof fetch=async (url,init)=>{
    signal.throwIfAborted();
    const response=await (o.fetchImpl ?? fetch)(url,{...init,signal,redirect:'error'});
    if (response.status===429) {
      const header=response.headers.get('retry-after');
      const delay=header && /^\d+$/.test(header) ? Number(header)*1000 : Date.parse(header ?? '')-o.clock();
      limited(Number.isFinite(delay) && delay>0 ? delay : MINUTE);
      throw Error('limited');
    }
    if (!response.ok || response.redirected) throw Error('unavailable');
    return response;
  };
  const m=t.instrument;
  if (m) {
    const get=marketAdapters(o.clock,request,o.proKey)[m.provider];
    const points=await get(m,{from:cutoff-15*MINUTE,to:cutoff},signal);
    const p=points.filter(p=>positive(p.price) && time(p.at) && p.at<=cutoff &&
      p.at<=p.retrievedAt).sort((a,b)=>b.at-a.at)[0];
    if (p) return cite({...base(t),instrument:instrumentKey(m),unit:m.currency,value:p.price,
      // This is the timestamp of a published series sample or a closed candle.
      // Only recorded evidence, never newly retrieved history, is used for replay.
      observedAt:p.at,availableAt:p.at,reference:p.reference});
    return;
  }
  const sec=t.descriptor.provider==='sec';
  if (sec && !o.secAgent?.trim()) return;
  const response=await request(t.url,{headers:sec?{'User-Agent':o.secAgent!}:{}});
  const data:unknown=await response.json();
  if (sec) return filing(t,row(data),cutoff);
  const chain=t.descriptor.provider==='llama_chains';
  if (!chain && ((row(data).slug!=null && row(data).slug!==t.descriptor.selector) ||
      (t.providerId ? String(row(data).id)!==t.providerId : row(data).slug!==t.descriptor.selector))) return;
  const points:Evidence[]=[];
  for (const o of array(chain?data:row(data).tvl).map(row)) {
    if (typeof o.date!=='number' || !time(o.date*1000)) continue;
    const at=o.date*1000;
    const value=chain?o.tvl:o.totalLiquidityUSD;
    if (typeof value!=='number' || !Number.isFinite(value) || value<0 || at>cutoff) continue;
    if (chain && at%DAY!==0) continue;
    const end=chain ? at+DAY : at;
    if (end>cutoff) continue;
    points.push(cite({...base(t),unit:'USD',value,observedAt:end,availableAt:end,reference:t.url+'#'+o.date}));
  }
  return points.sort((a,b)=>b.observedAt-a.observedAt)[0];
}
