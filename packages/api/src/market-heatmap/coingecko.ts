import type { CoingeckoClient } from '../coingecko/client.js'
import { getNetworkTrendingPools } from '../coingecko/feeds.js'
import { getTokensMulti } from '../coingecko/tokens.js'
import { COINGECKO_ATTRIBUTION, parseDecimal } from '../coingecko/helpers.js'
import { iso, validMint } from '../coingecko/market-reads.js'
import type { MarketHeatmapInterval, MarketHeatmapResponse, MarketHeatmapToken } from './types.js'

const period = {'5m':'m5','1h':'h1','6h':'h6','24h':'h24'} as const
export function createCoinHeatmap(client:CoingeckoClient){
  return {async getHeatmap(interval:MarketHeatmapInterval):Promise<MarketHeatmapResponse>{
    const base = {chain:'solana',source:'coingecko',limit:20,interval,scope:'Solana trending pool base tokens',
      attribution:COINGECKO_ATTRIBUTION,nextRefreshAt:null} as const
    const unavailable:MarketHeatmapResponse = {...base,tokens:[],status:'unavailable',stale:false,partial:false,
      fetchedAt:null,error:{code:'UPSTREAM_UNAVAILABLE',message:'Heatmap unavailable',retryable:true}}
    const pools = await getNetworkTrendingPools(client,'solana')
    if (!pools.ok || !Array.isArray(pools.data?.data)) return unavailable
    const seen=new Set<string>()
    const volumes=new Map<string,number|null>()
    const key=period[interval]
    let partial=false
    for (const p of pools.data.data) {
      const address=p?.attributes?.address
      const mint=p?.relationships?.base_token?.data?.id?.replace(/^solana_/,'')
      if (!address || !validMint(address) || !mint || !validMint(mint) || p.relationships?.base_token?.data?.id!=='solana_'+mint) {
        partial=true
        continue
      }
      if (seen.has(address)) continue
      seen.add(address)
      const v=parseDecimal(p.attributes?.volume_usd?.[key])
      const previous=volumes.get(mint)
      volumes.set(mint, v===null || v<0 || previous===null ? null : (previous??0)+v)
    }
    const tokens:MarketHeatmapToken[]=[]
    let stale=pools.stale
    let at=pools.fetchedAt
    if (volumes.size) {
      const res=await getTokensMulti(client,'solana',[...volumes.keys()].sort())
      if (!res.ok || !Array.isArray(res.data?.data)) return unavailable
      stale ||= res.stale
      at=Math.min(at,res.fetchedAt)
      for (const token of res.data.data) {
        const a=token?.attributes
        const address=a?.address
        if (!address || !volumes.has(address) || !a.symbol?.trim() || tokens.some(t=>t.address===address)) continue
        const total=parseDecimal(a.volume_usd?.[key])
        const volumeUsd=total ?? volumes.get(address)
        if (!volumeUsd || volumeUsd<=0) continue
        const change=parseDecimal(a.price_change_percentage?.[key])
        if (change===null) partial=true
        tokens.push({address,symbol:a.symbol,name:a.name??a.symbol,volumeUsd,volumeScope:total===null?'sampled pools':'token',
          priceChangePct:stale?null:change,priceUsd:stale?null:parseDecimal(a.price_usd),
          marketCapUsd:stale?null:parseDecimal(a.market_cap_usd),liquidityUsd:stale?null:parseDecimal(a.total_reserve_in_usd)})
      }
    }
    partial ||= tokens.length<volumes.size
    tokens.sort((a,b)=>b.volumeUsd-a.volumeUsd || a.address.localeCompare(b.address))
    return {...base,tokens:tokens.slice(0,20),stale,partial,fetchedAt:iso(at),
      status:stale?'stale':partial?'partial':'ready'}
  }}
}
