import type {WalletValuePage} from '@myboon/shared/wallet-summary'
import {SOL_MINT} from '@myboon/shared/latest-updates'
import {sdkAuthority} from '../phoenix/sdk.js'
import {pacificaGetJson} from '../pacifica/client.js'
import {COINGECKO_ATTRIBUTION} from '../coingecko/helpers.js'
import {readHistory,validMint} from '../coingecko/market-reads.js'
import {decimal} from './holdings.js'
import {money,usd} from './trading-result.js'
import {helius,iso,type Query} from './source-history.js'

type Point=WalletValuePage['points'][number]
export const native='So11111111111111111111111111111111111111111'
export const asset=(mint:string)=>mint===native?'solana:native:'+SOL_MINT:'solana:spl:'+mint
export function trader(q:Query){
  return q.phoenix.getRawSdkClient().pda.getTraderAddress({authority:sdkAuthority(q.wallet),traderPdaIndex:0,subaccountIndex:0})
}

// Direct anchors stand on their own. Never apply a reported fee again or infer
// interiors from UI amounts. Only accept independently reconciled exact deltas.
export function quantities(open:bigint,close:bigint,deltas:(bigint|null)[]){
  let running=open
  const values=deltas.map(d=>running+=d??0n)
  return running===close&&!deltas.includes(null)&&values.every(v=>v>=0n)?values:null
}
async function spot(q:Query,step:number,gaps:string[]){
  const client=q.io.coingecko
  if(!client){gaps.push('Historical prices unavailable');return []}
  const marketClient=client
  const [balances,history]=await Promise.all([helius(q,'balances',{limit:'100'}),helius(q,'history',{limit:'100',tokenAccounts:'balanceChanged'})])
  if(!Array.isArray(balances.balances)||!Array.isArray(history.data)||balances.pagination?.hasMore!==false||
    history.pagination?.hasMore!==false||history.data.some((r:any)=>r.error===null&&!r.balanceChanges?.length)){
    gaps.push('Incomplete historical inventory');return []
  }
  const changes=history.data.filter((r:any)=>r.error===null).flatMap((r:any)=>r.balanceChanges.map((c:any)=>({...c,time:r.timestamp*1000})))
  const mints=[...new Set<string>([native,...balances.balances.map((b:any)=>b.mint),...changes.map((c:any)=>c.mint)])]
  if(mints.some(m=>!m||!validMint(m)||balances.balances.filter((b:any)=>b.mint===m).length>1)){
    gaps.push('Incomplete token account coverage');return []
  }
  const closes=Array.from({length:(q.to-q.from)/step},(_,i)=>q.from+(i+1)*step)
  const series=[] as Awaited<ReturnType<typeof readMint>>[]
  async function readMint(mint:string){
    const direct=async(at:number)=>{
      const b=await helius(q,'balance-at',{mint,time:String(at/1000-1)}).catch(()=>null)
      return b&&b.mint===mint&&(!b.wallet||b.wallet===q.wallet)&&!b.hasMore&&!(b.accounts?.length>1)&&
        Number.isInteger(b.decimals)&&b.decimals>=0&&b.decimals<=255&&typeof b.balanceRaw==='string'&&/^\d+$/.test(b.balanceRaw)?b:null
    }
    const first=await direct(closes[0])
    const last=closes.length===1?first:await direct(q.to)
    const measured=new Map<number,bigint>()
    if(first)measured.set(closes[0],BigInt(first.balanceRaw))
    if(last)measured.set(q.to,BigInt(last.balanceRaw))
    if(first&&last&&first.decimals===last.decimals){
      const deltas=closes.slice(1).map(at=>{
        let delta=0n
        for(const c of changes)if(c.mint===mint&&c.time>=at-step&&c.time<at){
          if(c.decimals!==first.decimals||typeof c.amountRaw!=='string'||! /^-?\d+$/.test(c.amountRaw))return null
          delta+=BigInt(c.amountRaw)
        }
        return delta
      })
      quantities(BigInt(first.balanceRaw),BigInt(last.balanceRaw),deltas)?.forEach((n,i)=>measured.set(closes[i+1],n))
    }
    const marks=await readHistory(marketClient,{instrument:mint===native?'coin:solana':'solana:token:'+mint,
      interval:q.interval,from:q.from,to:q.to,currency:'USD'},Date.now()).catch(()=>null)
    return {mint,measured,scale:first?.decimals??last?.decimals,marks:new Map(marks?.points.map(p=>[Date.parse(p.time),String(p.close)]))}
  }
  // Keep provider fan-out bounded while allowing accounts with more than four
  // held assets to receive covered history instead of being rejected outright.
  for(let i=0;i<mints.length;i+=4) series.push(...await Promise.all(mints.slice(i,i+4).map(readMint)))
  return closes.flatMap(at=>{
    let total=0n
    const assets:string[]=[]
    for(const s of series){
      const units=s.measured.get(at),mark=s.marks.get(at)
      if(units===undefined||units!==0n&&!decimal(mark))return []
      if(units){total+=units*usd(mark!)/10n**BigInt(s.scale);assets.push(asset(s.mint))}
    }
    return [{at:iso(at),observedAt:iso(at-1000),valueUsd:money(total)!,assets:assets.sort()}]
  })
}

export async function readValues(q:Query){
  const {source,interval,from,to}=q
  const step=interval==='1h'?3600000:86400000
  const gaps:string[]=[]
  let points:Point[]=[]
  if(source==='pacifica'){
    const rows=await pacificaGetJson<{timestamp:number;account_equity:string}[]>('/portfolio?account='+q.wallet+'&time_range=all&limit=1000')
    const latest=new Map<number,Point>()
    for(const {timestamp:t,account_equity:valueUsd} of rows){
      if(!Number.isSafeInteger(t)||t<from||t>=to||!decimal(valueUsd))continue
      const close=Math.floor(t/step)*step+step
      if(close<=Date.now()&&(!latest.has(close)||Date.parse(latest.get(close)!.observedAt)<t))
        latest.set(close,{at:iso(close),observedAt:iso(t),valueUsd})
    }
    points=[...latest.values()]
  }else if(source==='phoenix'){
    const key=await trader(q)
    const rows=await q.phoenix.fetchJson<{startTime:number;endTime:number;value:number;traderPubkey?:string}[]>(
      '/v1/traders/'+key+'/portfolio-values?resolution='+interval+'&startTime='+from+'&endTime='+(to-1)+'&limit='+((to-from)/step))
    for(const row of rows){
      const at=(row.endTime+1)*1000
      if(row.traderPubkey&&row.traderPubkey!==key||at>to||at>Date.now()||at%step!==0||row.startTime*1000!==at-step||
         at<=from||!decimal(String(row.value)))continue
      points.push({at:iso(at),observedAt:iso(at-1000),valueUsd:String(row.value)})
    }
  }else if(source==='spot')points=await spot(q,step,gaps)
  else gaps.push(source==='meteora'?'Historical inventory and fees unavailable':'Historical cash unavailable')
  const unique=new Map(points.map(p=>[p.at,p]))
  points=[...unique.values()].sort((a,b)=>a.at.localeCompare(b.at))
  if(points.length<(to-from)/step&&!gaps.length)gaps.push(source==='spot'?'Unreconciled quantities or missing historical prices':'Missing or incomplete periods')
  return {interval,points,gaps,coverage:!points.length?'unavailable' as const:gaps.length?'partial' as const:'complete' as const,
    attribution:source==='spot'?COINGECKO_ATTRIBUTION:undefined,nextCursor:null}
}
