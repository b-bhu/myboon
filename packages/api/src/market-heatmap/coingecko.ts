import type { CoingeckoClient } from '../coingecko/client.js'
import { getNetworkTrendingPools } from '../coingecko/feeds.js'
import type { CoingeckoOnchainPool } from '../coingecko/pools.js'
import { getTokensMulti, type CoingeckoToken } from '../coingecko/tokens.js'
import { COINGECKO_ATTRIBUTION, parseDecimal } from '../coingecko/helpers.js'
import { iso, validMint } from '../coingecko/market-reads.js'
import type { MarketHeatmapInterval, MarketHeatmapResponse, MarketHeatmapToken } from './types.js'

const period = {'5m':'m5','1h':'h1','6h':'h6','24h':'h24'} as const
function percentage(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())) return null
  const parsed = parseDecimal(value)
  return parsed !== null && parsed >= -100 ? parsed : null
}

function readChange(
  token: CoingeckoToken,
  address: string,
  key: typeof period[MarketHeatmapInterval],
  included: CoingeckoOnchainPool[],
): Pick<MarketHeatmapToken, 'priceChangePct' | 'changeScope'> {
  const direct = percentage(token.attributes?.price_change_percentage?.[key])
  if (direct !== null) return { priceChangePct: direct, changeScope: 'token' }

  // The relationship sets the rank. Included resources can be in any order.
  const links = token.relationships?.top_pools?.data
  const first = Array.isArray(links) ? links[0] : undefined
  const missing = { priceChangePct: null }
  if (!first?.id || first.type !== 'pool') return missing
  const pool = included.find(p => p?.id === first.id && p.type === 'pool')
  const poolAddress = pool?.attributes?.address
  const base = pool?.relationships?.base_token?.data
  const id = 'solana_' + address
  if (!poolAddress || !validMint(poolAddress) || first.id !== 'solana_' + poolAddress ||
      base?.id !== id || (base.type !== undefined && base.type !== 'token') ||
      pool?.relationships?.quote_token?.data?.id === id) return missing

  const change = percentage(pool?.attributes?.price_change_percentage?.[key])
  return change === null ? missing : { priceChangePct: change, changeScope: 'top pool' }
}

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
      const res=await getTokensMulti(client,'solana',[...volumes.keys()].sort(),{include:'top_pools'})
      if (!res.ok || !Array.isArray(res.data?.data)) return unavailable
      stale ||= res.stale
      at=Math.min(at,res.fetchedAt)
      const included = Array.isArray(res.data.included) ? res.data.included : []
      for (const token of res.data.data) {
        const a=token?.attributes
        const address=a?.address
        if (!address || !volumes.has(address) || !a.symbol?.trim() || tokens.some(t=>t.address===address)) continue
        if ((token.id !== undefined && token.id !== 'solana_' + address) ||
            (token.type !== undefined && token.type !== 'token')) continue
        const total=parseDecimal(a.volume_usd?.[key])
        const volumeUsd=total ?? volumes.get(address)
        if (!volumeUsd || volumeUsd<=0) continue
        const change = readChange(token, address, key, included)
        if (change.priceChangePct===null) partial=true
        tokens.push({address,symbol:a.symbol,name:a.name??a.symbol,volumeUsd,volumeScope:total===null?'sampled pools':'token',
          ...(stale ? { priceChangePct: null } : change),priceUsd:stale?null:parseDecimal(a.price_usd),
          marketCapUsd:stale?null:parseDecimal(a.market_cap_usd),liquidityUsd:stale?null:parseDecimal(a.total_reserve_in_usd)})
      }
    }
    partial ||= tokens.length<volumes.size
    tokens.sort((a,b)=>b.volumeUsd-a.volumeUsd || a.address.localeCompare(b.address))
    return {...base,tokens:tokens.slice(0,20),stale,partial,fetchedAt:iso(at),
      status:stale?'stale':partial?'partial':'ready'}
  }}
}
