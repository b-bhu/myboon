import type { Contributions,WalletPerformanceResponse } from '@myboon/shared/wallet-summary'
import { SOL_MINT,SOL_POOL } from '@myboon/shared/latest-updates'
import { readHistory } from '../coingecko/market-reads.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import { money,usd } from './trading-result.js'
import type { Ledger,Period } from './wallet-history.js'

type Driver='market'|'external'|'trading'|'fees'|'rewards'
export type Evidence={opening:string|null;closing:string|null;segments:{quantityRaw:string;decimals:number;from:string|null;to:string|null}[];
  flows:{kind:Exclude<Driver,'market'>|'internal';usd:string|null}[]}
export function reconcile(evidence:Evidence):Contributions{
  const {opening,closing,segments,flows}=evidence
  const delta=opening!==null&&closing!==null?usd(closing)-usd(opening):null
  const totals:Record<Driver,bigint|null>={market:null,external:null,trading:null,fees:null,rewards:null}
  if(segments.length&&segments.every(s=>s.from!==null&&s.to!==null))totals.market=segments.reduce(
    (n,s)=>n+BigInt(s.quantityRaw)*(usd(s.to!)-usd(s.from!))/10n**BigInt(s.decimals),0n)
  for(const kind of ['external','trading','fees','rewards'] as const){
    const matches=flows.filter(f=>f.kind===kind)
    if(matches.length&&matches.every(f=>f.usd!==null))totals[kind]=matches.reduce((n,f)=>n+usd(f.usd!),0n)
  }
  const supported=Object.values(totals).reduce<bigint>((n,x)=>n+(x??0n),0n)
  return {opening,closing,delta:money(delta),market:money(totals.market),external:money(totals.external),fees:money(totals.fees),
    rewards:money(totals.rewards),trading:money(totals.trading),unexplained:money(delta===null?null:delta-supported)}
}

export async function readPerformance(period:Period,ledger:Ledger,client?:CoingeckoClient):Promise<WalletPerformanceResponse>{
  const blank=reconcile({opening:null,closing:null,segments:[],flows:[]})
  const gaps=[...ledger.gaps,'Opening positions for the full portfolio are unavailable']
  const res:WalletPerformanceResponse={...blank,scope:period.from+' – '+period.to,asOf:ledger.asOf,gaps,byPosition:[],attribution:ledger.attribution}
  if(!ledger.native || !client){gaps.push('Native opening or closing evidence missing');return res}
  const key='solana:native:'+SOL_MINT
  const history=await readHistory(client,{instrument:'solana:pool:'+SOL_POOL,from:Date.parse(period.from),to:Date.parse(period.to),
    interval:'1h',currency:'USD',since:true},Date.now()).catch(()=>null)
  if(!history){gaps.push('Matching historical marks unavailable');return res}
  res.attribution=history.attribution
  const marks=new Map([...history.points,...(history.baseline?[history.baseline]:[])].map(p=>[Date.parse(p.time),String(p.close)]))
  const mark=(at:string)=>marks.get(Date.parse(at))??null
  const value=(amount:bigint,at:string)=>mark(at)?money(amount*usd(mark(at)!)/1000000000n):null
  const evidence:Evidence={opening:value(ledger.native.opening,period.from),closing:value(ledger.native.closing,period.to),segments:[],flows:[]}
  let quantity=ledger.native.opening,at=period.from
  for(const event of [...ledger.events].reverse()){
    if(event.status!=='confirmed')continue
    for(const leg of event.legs.filter(l=>l.assetKey===key)){
      evidence.segments.push({quantityRaw:String(quantity),decimals:9,from:mark(at),to:mark(event.at)})
      quantity+=BigInt(leg.deltaRaw)
      at=event.at
      if(event.kind==='fee')evidence.flows.push({kind:'fees',usd:value(BigInt(leg.deltaRaw),at)})
    }
  }
  evidence.segments.push({quantityRaw:String(quantity),decimals:9,from:mark(at),to:mark(period.to)})
  if(evidence.segments.some(s=>!s.from||!s.to))gaps.push('Exact event-time prices missing')
  if(quantity!==ledger.native.closing){gaps.push('Native transaction mismatch');return res}
  res.byPosition.push({assetKey:key,...reconcile(evidence)})
  return res
}
