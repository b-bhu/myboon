import type { CoingeckoClient, CoingeckoResult } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION, parseDecimal } from '../coingecko/helpers.js'
import { getTokenTopHolders } from '../coingecko/tokens.js'
import { getTokenTopTraders } from '../coingecko/charts.js'
import { getWalletTrades, getWalletTransfers } from '../coingecko/wallets.js'
import { iso, validMint } from '../coingecko/market-reads.js'
import type { SeedTokenSnapshot, WalletActivity, WalletActivityResult, WalletActivityService } from './types.js'

type Page<T>={data?:T[],meta?:{next_cursor?:string|null}}
type State = 'ready'|'partial'|'unavailable'
async function pages<T>(fetch:(cursor?:string)=>Promise<CoingeckoResult<Page<T>>>,visit:(row:T)=>void):Promise<State>{
  let cursor:string|undefined
  const seen=new Set<string>()
  for(let i=0;i<2;i++){
    const p=await fetch(cursor)
    if(!p.ok || p.stale || !Array.isArray(p.data?.data)) return i?'partial':'unavailable'
    p.data.data.forEach(visit)
    const next=p.data.meta?.next_cursor
    if(next===null) return 'ready'
    if(!next || seen.has(next)) break
    seen.add(next)
    cursor=next
  }
  return 'partial'
}
function state(results:State[]):State {
  if(!results.length || results.every(s=>s==='unavailable')) return 'unavailable'
  return results.every(s=>s==='ready')?'ready':'partial'
}
function newest<T extends {observedAt:string;id:string}>(a:T,b:T){
  return b.observedAt.localeCompare(a.observedAt)||a.id.localeCompare(b.id)
}
export function coinWalletActivity(client:CoingeckoClient,seeds:()=>Promise<SeedTokenSnapshot>,now=Date.now):WalletActivityService {
  return {async getActivity(){
    const sample=await seeds().catch(()=>null)
    const tokens=sample && !sample.stale ? sample.tokens.slice(0,3) : []
    const provenance:NonNullable<WalletActivityResult['provenance']>=[]
    const activities=new Map<string,WalletActivity>()
    type Transfer=NonNullable<WalletActivityResult['transfers']>[number]
    const transfers=new Map<string,Transfer>()
    const wallets=new Set<string>()
    let partial=false
    const groups=await Promise.all(tokens.map(async token=>{
      const [h,t]=await Promise.all([getTokenTopHolders(client,'solana',token.address,{holders:3}),
        getTokenTopTraders(client,'solana',token.address,{traders:3})])
      const holders=h.ok&&!h.stale?h.data?.data?.attributes?.holders:undefined
      const traders=t.ok&&!t.stale?t.data?.data?.attributes?.traders:undefined
      if(!Array.isArray(holders)||!Array.isArray(traders)) partial=true
      return {token,holders,traders}
    }))
    for(let i=0;i<3;i++) for(const {token,holders,traders} of groups) for(const role of ['trader','holder'] as const) {
      const wallet=(role==='holder'?holders:traders)?.[i]?.address
      if(!wallet || !validMint(wallet) || (wallets.size>=3&&!wallets.has(wallet))) continue
      wallets.add(wallet)
      provenance.push({wallet,seed:token.address,role})
    }
    const to=Math.floor(now()/60000)*60, from=to-30*86400
    function stamp(at?:string,hash?:string){
      const ms=Date.parse(at??'')
      return hash && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(hash) && ms>=from*1000 && ms<=to*1000 ? iso(ms):null
    }
    const outcomes=await Promise.all([...wallets].map(async wallet=>Promise.all([
      pages(cursor=>getWalletTrades(client,'solana',wallet,{from,to,cursor,perPage:100,includeAnomalous:false}),event=>{
        const a=event?.attributes
        const observedAt=stamp(a?.block_timestamp,a?.tx_hash)
        if(!observedAt || !event.id || !a?.tx_hash || a.tx_from_address!==wallet || a.is_anomalous || activities.has(event.id)) return
        const token=tokens.find(t=>t.address===a.to_token_address||t.address===a.from_token_address)
        if(!token || !validMint(a.to_token_address??'')||!validMint(a.from_token_address??'')||a.from_token_address===a.to_token_address) return
        const buy=token.address===a.to_token_address
        const amount=parseDecimal(buy?a.to_token_amount:a.from_token_amount)
        if(!amount||amount<=0) return
        activities.set(event.id,{id:event.id,walletAddress:wallet,walletLabels:[],classificationToken:token,
          action:buy?'buy':'sell',tokenAddress:token.address,tokenSymbol:token.symbol,amount,
          priceUsd:parseDecimal(buy?a.price_to_in_usd:a.price_from_in_usd),valueUsd:parseDecimal(a.volume_in_usd),
          signature:a.tx_hash,observedAt})
      }),
      pages(cursor=>getWalletTransfers(client,'solana',wallet,{from,to,cursor,perPage:100}),event=>{
        const a=event?.attributes
        const observedAt=stamp(a?.block_timestamp,a?.tx_hash)
        if(!observedAt || !event.id || !a?.tx_hash || !a.token_address || !validMint(a.token_address) || transfers.has(event.id)) return
        if(a.direction!=='in' && a.direction!=='out') return
        if(a.direction==='in'?a.to_address!==wallet:a.from_address!==wallet) return
        transfers.set(event.id,{id:event.id,wallet,signature:a.tx_hash,mint:a.token_address,direction:a.direction,
          amount:parseDecimal(a.amount),observedAt})
      }),
    ])))
    const streams={trades:state(outcomes.map(o=>o[0])),transfers:state(outcomes.map(o=>o[1]))}
    const empty=tokens.length>0&&!wallets.size&&!partial
    const failed=!empty && streams.trades==='unavailable' && streams.transfers==='unavailable'
    partial ||= !empty && (streams.trades!=='ready'||streams.transfers!=='ready')
    const result:WalletActivityResult={chain:'solana',source:'coingecko',attribution:COINGECKO_ATTRIBUTION,
      status:failed?'unavailable':partial?'partial':'ready',partial,stale:false,provenance,streams,
      coverage:{tokens,walletCount:wallets.size,limited:true,lookbackDays:30},
      activities:[...activities.values()].sort(newest).slice(0,20),transfers:[...transfers.values()].sort(newest).slice(0,20),
      fetchedAt:failed?null:iso(to*1000),nextRefreshAt:null,
      ...(failed?{error:{code:'PROVIDER_UNAVAILABLE',message:'Wallet activity unavailable',retryable:true}}:{})}
    return result
  }}
}
