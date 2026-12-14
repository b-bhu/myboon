import { randomUUID } from 'node:crypto'
import type { WalletEvent,WalletLeg,WalletHistoryPage } from '@myboon/shared/wallet-summary'
import { SOL_MINT } from '@myboon/shared/latest-updates'
import type { CoingeckoClient,CoingeckoResult } from '../coingecko/client.js'
import { getWalletTrades,getWalletTransfers,type CoingeckoWalletTrade,type CoingeckoWalletTransfer } from '../coingecko/wallets.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { validAssetKey,decimal } from './holdings.js'

export type Period={solana:string;from:string;to:string;assetKey?:string;evm?:string}
export type Ledger=Omit<WalletHistoryPage,'nextCursor'> & {native?:{opening:bigint;closing:bigint}}
const nativeKey='solana:native:'+SOL_MINT
type TokenBalance={owner:string;mint:string;uiTokenAmount:{amount:string;decimals:number}}
type Tx={blockTime:number;transaction:{message:{accountKeys:{pubkey:string}[];instructions?:{
    program?:string;parsed?:{type?:string;info?:{source?:string;destination?:string;lamports?:number}}
  }[]}};meta:{
  err:unknown;fee:number;preBalances:number[];postBalances:number[];preTokenBalances:TokenBalance[];postTokenBalances:TokenBalance[]
}}

export function confirmedEvents(wallet:string,tx:string,data:Tx) {
  const meta=data.meta
  const index=data.transaction.message.accountKeys.findIndex(k=>k.pubkey===wallet)
  if(index<0 || !meta || meta.err || !Number.isSafeInteger(data.blockTime))throw new Error('Unconfirmed transaction')
  const before=meta.preBalances[index],after=meta.postBalances[index],fee=index===0?meta.fee:0
  if(![before,after,fee].every(Number.isSafeInteger))throw new Error('Unsafe quantity')
  const base={at:new Date(data.blockTime*1000).toISOString(),tx,sources:['Solana'],status:'confirmed' as const}
  const events:WalletEvent[]=[]
  const deltas=new Map<string,{amount:bigint;decimals:number}>()
  deltas.set(nativeKey,{amount:BigInt(after)-BigInt(before)+BigInt(fee),decimals:9})
  for(const [balances,sign] of [[meta.preTokenBalances,-1n],[meta.postTokenBalances,1n]] as const){
    for(const b of balances??[]){
      if(b.owner!==wallet)continue
      const key='solana:spl:'+b.mint
      if(!validAssetKey(key))continue
      const {amount,decimals}=b.uiTokenAmount
      const prior=deltas.get(key)
      if(prior && prior.decimals!==decimals)throw new Error('Ambiguous precision')
      deltas.set(key,{amount:(prior?.amount??0n)+sign*BigInt(amount),decimals})
    }
  }
  const legs=[...deltas].flatMap(([assetKey,{amount,decimals}])=>amount?[{assetKey,deltaRaw:String(amount),decimals}]:[])
  // Net SOL changes can also reflect rent, collateral or staking. Only call a
  // transfer when a parsed System instruction proves the exact signed quantity.
  const nativeTransfer=legs.length===1 && legs[0].assetKey===nativeKey && data.transaction.message.instructions?.some(i=>{
    const info=i.parsed?.info
    if(i.program!=='system'||i.parsed?.type!=='transfer'||!info||!Number.isSafeInteger(info.lamports))return false
    const amount=info.source===wallet?-info.lamports!:info.destination===wallet?info.lamports!:0
    return String(amount)===legs[0].deltaRaw
  })
  if(legs.length)events.push({...base,id:tx+':net',kind:nativeTransfer?'transfer':'unknown',legs})
  if(fee)events.push({...base,id:tx+':fee',kind:'fee',legs:[{assetKey:nativeKey,deltaRaw:String(-fee),decimals:9}]})
  return {events,before:BigInt(before),after:BigInt(after)}
}

async function readChain(url:string,period:Period,gaps:string[]){
  async function rpc<T>(method:string,params:unknown[]):Promise<T>{
    const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(6000),
      body:JSON.stringify({jsonrpc:'2.0',id:'wallet-history',method,params})})
    const body=await res.json() as {result:T}
    if(!res.ok || !body.result)throw new Error('Chain unavailable')
    return body.result
  }
  const signatures=await rpc<{signature:string;err:unknown;blockTime:number|null}[]>('getSignaturesForAddress',
    [period.solana,{limit:21,commitment:'confirmed'}])
  const start=Date.parse(period.from),end=Date.parse(period.to)
  let complete=signatures.length<=20 && signatures.every(s=>s.blockTime!==null)
  if(!complete)gaps.push('Partial chain window')
  const target=signatures.slice(0,20).filter(s=>s.blockTime && s.blockTime*1000>=start && s.blockTime*1000<end)
  const events:WalletEvent[]=[]
  let opening:bigint|undefined,closing:bigint|undefined
  for(let i=0;i<target.length;i+=4) {
    const results=await Promise.allSettled(target.slice(i,i+4).map(async s=>{
      if(s.err)throw new Error('Unverified fee')
      const data=await rpc<Tx>('getTransaction',[s.signature,{encoding:'jsonParsed',commitment:'confirmed',maxSupportedTransactionVersion:0}])
      if(data.blockTime!==s.blockTime)throw new Error('Time mismatch')
      return confirmedEvents(period.solana,s.signature,data)
    }))
    for(const r of results){
      if(r.status==='rejected'){complete=false;gaps.push('Incomplete transaction evidence');continue}
      if(opening!==undefined && opening!==r.value.after)complete=false
      opening=r.value.before
      closing??=r.value.after
      events.push(...r.value.events)
    }
  }
  return {events,native:complete && opening!==undefined && closing!==undefined?{opening,closing}:undefined}
}

type Evidence={tx:string;id:string;kind:'swap'|'transfer';at:string;legs:WalletLeg[];venue?:string}
export function mergeEvents(chain:WalletEvent[],provider:Evidence[]){
  const events=[...chain]
  const unique=new Map(provider.map(e=>[e.tx+'|'+e.id,e]))
  for(const e of unique.values()){
    const event=events.find(a=>a.tx===e.tx && a.id.endsWith(':net'))
    const duplicate=e.kind==='transfer' && [...unique.values()].some(other=>other.kind==='swap' && other.tx===e.tx &&
      other.legs.some(l=>l.assetKey===e.legs[0]?.assetKey && l.deltaRaw===e.legs[0].deltaRaw))
    if(duplicate)continue
    if(event && event.legs.length===e.legs.length && e.legs.every(l=>event.legs.some(c=>
      c.assetKey===l.assetKey && c.deltaRaw===l.deltaRaw && c.decimals===l.decimals)) && event.kind==='unknown'){
      event.kind=e.kind
      event.venue=e.venue
      event.sources.push('CoinGecko')
      continue
    }
    events.push({...e,id:e.tx+':'+e.id,status:event?'ambiguous':'unverified',sources:['CoinGecko']})
  }
  return events.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||a.id.localeCompare(b.id))
}

type ProviderPage<T>={data?:T[];meta?:{next_cursor?:string|null}}
/** Merge bounded source pages before sorting so one slow stream cannot displace a newer event. */
export async function providerPages<T>(read:(cursor?:string)=>Promise<CoingeckoResult<ProviderPage<T>>>,
  label:string,gaps:string[]){
  const rows:T[]=[]
  const seen=new Set<string>()
  let cursor:string|undefined
  for(let page=0;page<3;page++){
    const response=await read(cursor).catch(()=>null)
    if(!response?.ok||response.stale||!Array.isArray(response.data?.data)){
      gaps.push(label+' source unavailable')
      return page===0?null:rows
    }
    rows.push(...response.data.data.filter(Boolean))
    const next=response.data.meta?.next_cursor
    if(!next)return rows
    if(typeof next!=='string'||seen.has(next))break
    seen.add(next)
    cursor=next
  }
  gaps.push(label+' page limit reached')
  return rows
}

export async function readLedger(period:Period,client?:CoingeckoClient,rpcUrl?:string):Promise<Ledger>{
  const gaps=['Venue history unavailable','Transfers without verified ownership stay unclassified']
  const {solana,from,to}=period
  const chain=rpcUrl?readChain(rpcUrl,period,gaps).catch(()=>null):null
  const evidence:Evidence[]=[]
  let provider=false
  const decimals=new Map<string,number>()
  if(client){
    const [transfers,trades]=await Promise.all([
      providerPages<CoingeckoWalletTransfer>(cursor=>getWalletTransfers(client,'solana',solana,{from,to,perPage:300,cursor}),'Transfer',gaps),
      providerPages<CoingeckoWalletTrade>(cursor=>getWalletTrades(client,'solana',solana,{from,to,perPage:300,cursor}),'Trade',gaps),
    ])
    if(transfers){
      provider=true
      for(const {id,attributes:a} of transfers){
        const key='solana:spl:'+a?.token_address
        if(!id||!a?.tx_hash||!a.block_timestamp||!validAssetKey(key)||
          (a.direction==='in'?a.to_address:a.from_address)!==solana||!/^\d+$/.test(a.amount_raw??'')||
          !Number.isInteger(a.decimals)||a.decimals!<0||a.decimals!>255||!['in','out'].includes(a.direction??'')){gaps.push('Incomplete transfer');continue}
        decimals.set(key,a.decimals!)
        evidence.push({tx:a.tx_hash,id:'transfer:'+id,at:a.block_timestamp,kind:'transfer',
          legs:[{assetKey:key,deltaRaw:(a.direction==='out'?'-':'')+a.amount_raw,decimals:a.decimals!}]})
      }
    }
    if(trades){
      provider=true
      const onchain=await chain
      for(const event of onchain?.events??[])for(const leg of event.legs)decimals.set(leg.assetKey,leg.decimals)
      for(const {id,attributes:a} of trades){
        if(!id||!a?.tx_hash||!a.block_timestamp||a.is_anomalous||a.tx_from_address!==solana){gaps.push('Incomplete trade');continue}
        const legs:WalletLeg[]=[]
        for(const [mint,amount,sign] of [[a.from_token_address,a.from_token_amount,'-'],[a.to_token_address,a.to_token_amount,'']] as const){
          const key='solana:spl:'+mint
          const scale=decimals.get(key)
          if(scale===undefined||scale<0||scale>255||!decimal(amount)||amount.startsWith('-'))continue
          const [whole,fraction='']=amount.split('.')
          if(fraction.length>scale)continue
          legs.push({assetKey:key,deltaRaw:sign+BigInt(whole+fraction.padEnd(scale,'0')).toString(),decimals:scale})
        }
        if(legs.length!==2){gaps.push('Trade precision unavailable');continue}
        evidence.push({tx:a.tx_hash,id:'swap:'+id,at:a.block_timestamp,kind:'swap',venue:a.pool_dex,legs})
      }
    }
  }
  const confirmed=await chain
  if(!confirmed&&!provider)throw new Error('Unavailable')
  if(!confirmed)gaps.push('Chain and native SOL unavailable')
  const window=mergeEvents(confirmed?.events??[],evidence).filter(e=>Date.parse(e.at)>=Date.parse(from)&&Date.parse(e.at)<Date.parse(to))
  const matching=new Set(window.filter(e=>e.legs.some(l=>l.assetKey===period.assetKey)).map(e=>e.tx))
  const events=window.filter(e=>!period.assetKey||e.legs.some(l=>l.assetKey===period.assetKey)||
    (e.kind==='fee' && matching.has(e.tx)))
  return {events,gaps:[...new Set(gaps)],asOf:new Date().toISOString(),native:confirmed?.native,
    ...(provider?{attribution:COINGECKO_ATTRIBUTION}:{})}
}

// Cursors identify a bounded, short-lived merged snapshot. Never serialize addresses
// or private history into a URL. Replaying the same cursor is safe on retry.
export function historyPager(){
  const pages=new Map<string,{scope:string;ledger:Ledger;offset:number;expires:number}>()
  return (period:Period,cursor?:string,initial?:Ledger):WalletHistoryPage|null=>{
    const scope=JSON.stringify(period)
    const now=Date.now()
    for(const [key,p] of pages)if(p.expires<=now)pages.delete(key)
    const entry=cursor?pages.get(cursor):initial?{scope,ledger:initial,offset:0,expires:now+300000}:null
    if(entry?.scope!==scope)return null
    const {ledger,offset}=entry
    const events=ledger.events.slice(offset,offset+40)
    const nextCursor=offset+events.length<ledger.events.length?randomUUID():null
    if(nextCursor){
      if(pages.size>=128)pages.delete(pages.keys().next().value!)
      pages.set(nextCursor,{...entry,offset:offset+events.length})
    }
    return {events,nextCursor,asOf:ledger.asOf,gaps:ledger.gaps,attribution:ledger.attribution}
  }
}
