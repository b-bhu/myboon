import type { Holding,TradingResult,WalletEvent } from '@myboon/shared/wallet-summary'
import type { CoingeckoClient } from '../coingecko/client.js'
import { getWalletPnl } from '../coingecko/wallets.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { decimal } from './holdings.js'

const scale=10n**12n
export function usd(value:string):bigint{
  if(!decimal(value))throw new Error('Invalid USD')
  const [whole,frac='']=value.replace('-','').split('.')
  return (value.startsWith('-')?-1n:1n)*(BigInt(whole)*scale+BigInt(frac.slice(0,12).padEnd(12,'0')))
}
export function money(v:bigint|null):string|null{
  if(v===null)return null
  const n=v<0n?-v:v
  return (v<0n?'-':'')+String(n/scale)+'.'+String(n%scale).padStart(12,'0')
}

export function acquisition(holding:Holding,events:WalletEvent[],complete:boolean){
  if(!complete)return null
  let units=0n,cost=0n,realized=0n
  for(const event of [...events].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))){
    const legs=event.legs.filter(l=>l.assetKey===holding.assetKey)
    if(!legs.length)continue
    if(event.status!=='confirmed'||event.kind!=='swap'||legs.length!==1)return null
    const leg=legs[0]
    if(leg.decimals!==holding.decimals||!decimal(leg.usd))return null
    const amount=BigInt(leg.deltaRaw)
    const value=usd(leg.usd)
    if(amount>0n){
      cost+=value<0n?-value:value
      for(const fee of events.filter(e=>e.kind==='fee'&&e.tx&&e.tx===event.tx)){
        if(fee.status!=='confirmed')return null
        for(const charge of fee.legs){
          if(!decimal(charge.usd))return null
          const paid=usd(charge.usd)
          cost+=paid<0n?-paid:paid
        }
      }
    }else{
      if(units+amount<0n || units===0n)return null
      const removed=cost*(-amount)/units
      cost-=removed
      realized+=(value<0n?-value:value)-removed
    }
    units+=amount
  }
  if(units!==BigInt(holding.quantityRaw)||units<=0n)return null
  return {acquisitionUsd:money(cost*10n**BigInt(holding.decimals)/units),realizedUsd:money(realized),
    unrealizedUsd:decimal(holding.valueUsd)?money(usd(holding.valueUsd)-cost):null}
}

export async function readTradingResult(solana:string,holding:Holding,client?:CoingeckoClient):Promise<TradingResult>{
  const result=client && holding.kind==='spl'?await getWalletPnl(client,solana,['solana'],{perPage:300}).catch(()=>null):null
  const attrs=result?.ok&&!result.stale?result.data.data?.attributes:undefined
  const matches=attrs?.wallet_address===solana?attrs.token_stats?.filter(a=>a.network==='solana'&&a.address===holding.mint&&a.decimals===holding.decimals):[]
  const stat=matches?.length===1?matches[0]:undefined
  const valid=stat && decimal(stat.total_buy_token_amount) && decimal(stat.total_sell_token_amount)
    && (usd(stat.total_buy_token_amount)-usd(stat.total_sell_token_amount))*10n**BigInt(holding.decimals)===BigInt(holding.quantityRaw)*scale
  return {assetKey:holding.assetKey,scope:'Provider trading history · all time',asOf:new Date(result?.ok?result.fetchedAt:Date.now()).toISOString(),
    source:valid?'CoinGecko':'Unverified',method:'Weighted average including direct acquisition fees requires complete evidence',
    averageBuyUsd:valid&&decimal(stat.average_buy_price_usd)?stat.average_buy_price_usd:null,acquisitionUsd:null,
    realizedUsd:valid&&decimal(stat.realized_pnl_usd)?stat.realized_pnl_usd:null,
    unrealizedUsd:valid&&decimal(stat.unrealized_pnl_usd)?stat.unrealized_pnl_usd:null,
    gaps:['Incoming basis and complete fee history unavailable',...(!valid?['Provider quantities not reconciled']:[])],
    ...(valid?{attribution:COINGECKO_ATTRIBUTION}:{})}
}
