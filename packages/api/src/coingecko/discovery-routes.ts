import { Hono } from 'hono'
import { getPoolLiquidityEvents } from './charts.js'
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import { getCategories, getCategoryPools, getNetworkNewPools, getNetworkTrendingPools, getTrendingPoolSearch } from './feeds.js'
import { COINGECKO_ATTRIBUTION as attribution, parseDecimal } from './helpers.js'
import { iso, validCoin, validMint } from './market-reads.js'
import type { CoingeckoPoolsListResponse } from './pools.js'
import { indicator, type IndicatorSource } from './indicators.js'

function pageNumber(value?:string) {
  return value===undefined ? 1 : /^(?:[1-9]|10)$/.test(value)?Number(value):0
}
function pools(res:CoingeckoResult<CoingeckoPoolsListResponse>,scope:string,page:number,ranked=false) {
  if(!res.ok||res.stale||!Array.isArray(res.data?.data)) return null
  const seen=new Set<string>()
  const items=res.data.data.flatMap(p=>{
    const a=p?.attributes, r=p?.relationships
    const network=r?.network?.data?.id??p?.id?.split('_')[0]
    const pool=a?.address,base=r?.base_token?.data?.id,quote=r?.quote_token?.data?.id
    if(!network || (scope==='solana' && network!=='solana') || !pool || !base || !quote ||
        !base.startsWith(network+'_') || !quote.startsWith(network+'_') || (network==='solana'&&!validMint(pool))) return []
    const poolId=network+':'+pool
    if(seen.has(poolId)) return []
    seen.add(poolId)
    // Trending search is zero-based. Preserve gaps when pools are filtered out.
    const index=ranked?a.trending_rank:undefined
    const rank=typeof index==='number'&&Number.isSafeInteger(index)&&index>=0&&index<Number.MAX_SAFE_INTEGER
      ? index+1 : undefined
    return [{poolId,pool,base:base.slice(network.length+1),quote:quote.slice(network.length+1),network,
      name:a.name??a.pool_name??pool,venue:r.dex?.data?.id,createdAt:a.pool_created_at,
      rank,rankAt:rank===undefined?undefined:iso(res.fetchedAt),
      liquidityUsd:parseDecimal(a.reserve_in_usd),volumeUsd:parseDecimal(a.volume_usd?.h24??a.h24_volume_usd),period:'24h'}]
  })
  return {scope,asOf:iso(res.fetchedAt),attribution,items,coverage:'sample',
    nextCursor:!ranked&&res.data.data.length===20&&page<10?String(page+1):null}
}
export function discoveryRoutes(client:CoingeckoClient, sources:Partial<Record<'sentiment'|'us-etf-flows',IndicatorSource>>={}) {
  const app=new Hono()
  // Scope event reads to recently displayed, explicitly supported venues.
  const verified=new Map<string,number>()
  function remember(body:ReturnType<typeof pools>){
    if(!body) return
    for(const item of body.items) {
      if(item.network!=='solana'||!['pumpswap','meteora-damm-v2','meteora-dynamic-amm-v2'].includes(item.venue??'')) continue
      verified.set(item.pool,Date.now()+300000)
      if(verified.size>500) verified.delete(verified.keys().next().value!)
    }
  }
  app.get('/market/discovery',async c=>{
    const {kind,cursor}=c.req.query()
    const page=pageNumber(cursor)
    if(!page||!['search','trending','new'].includes(kind)||(kind==='search'&&cursor!==undefined))
      return c.json({error:'Invalid discovery request'},400)
    const result=kind==='search'?await getTrendingPoolSearch(client,{pools:10}):
      kind==='new'?await getNetworkNewPools(client,'solana',{page}):await getNetworkTrendingPools(client,'solana',{page})
    const body=pools(result,kind==='search'?'cross-network':'solana',page,kind==='search')
    remember(body)
    return body ? c.json(body) : c.json({error:'Discovery unavailable'},503)
  })
  app.get('/market/discovery/:network/:pool/liquidity',async c=>{
    const {network,pool}=c.req.param()
    const cursor=c.req.query('cursor')
    const unsupported={scope:network,coverage:'unsupported',items:[],nextCursor:null,attribution}
    if(network!=='solana') return c.json(unsupported)
    if(!validMint(pool)||(cursor!==undefined && (!cursor||cursor.length>512))) return c.json({error:'Invalid discovery request'},400)
    if((verified.get(pool)??0)<=Date.now()) return c.json(unsupported)
    const res=await getPoolLiquidityEvents(client,network,pool,{cursor,perPage:20})
    if(!res.ok && (res.status===400||res.reason==='plan_required'||res.reason==='not_found')) return c.json(unsupported)
    if(!res.ok||res.stale||!Array.isArray(res.data?.data)) return c.json({error:'Discovery unavailable'},503)
    const ids=new Set<string>()
    const items=res.data.data.flatMap(e=>{
      const a=e?.attributes
      if(!e?.id||ids.has(e.id)||!a?.block_timestamp||!Number.isFinite(Date.parse(a.block_timestamp))||
        (a.kind!=='add'&&a.kind!=='remove')) return []
      ids.add(e.id)
      return [{id:e.id,kind:a.kind,observedAt:a.block_timestamp,volumeUsd:parseDecimal(a.volume_in_usd),
        amounts:[{mint:a.base_token_address,amount:a.base_token_amount},{mint:a.quote_token_address,amount:a.quote_token_amount}]}]
    })
    const next=res.data.meta?.next_cursor
    return c.json({scope:network,coverage:items.length===res.data.data.length?'page':'partial',items,
      asOf:iso(res.fetchedAt),nextCursor:next&&next!==cursor?next:null,attribution})
  })
  app.get('/market/activity/attention',async c=>{
    // Both figures come from the same search snapshot. No historical ranks
    // are retained, so no change in rank or net capital flow is inferred.
    const body=pools(await getTrendingPoolSearch(client,{pools:10}),'cross-network',1,true)
    remember(body)
    return body?c.json(body):c.json({error:'Activity data unavailable'},503)
  })
  app.get('/market/activity/sectors',async c=>{
    const {categoryId,cursor}=c.req.query()
    const page=pageNumber(cursor)
    if(!page||(categoryId!==undefined&&!validCoin(categoryId))) return c.json({error:'Invalid sector request'},400)
    if(categoryId){
      const body=pools(await getCategoryPools(client,categoryId,{page}),'solana',page)
      remember(body)
      if(!body) return c.json({error:'Activity data unavailable'},503)
      return c.json({...body,period:'24h',network:body.scope,categories:[],constituents:body.items})
    }
    const res=await getCategories(client,{page})
    if(!res.ok||res.stale||!Array.isArray(res.data?.data)) return c.json({error:'Activity data unavailable'},503)
    const categories=res.data.data.flatMap(c=>c.id&&validCoin(c.id)&&c.attributes?.name?[{
      id:c.id,name:c.attributes.name,volumeUsd:parseDecimal(c.attributes.h24_volume_usd),
      change:parseDecimal(c.attributes.h24_price_change_percentage_usd),
    }]:[])
    return c.json({network:'cross-network',period:'24h',asOf:iso(res.fetchedAt),categories,constituents:[],
      coverage:'sample',attribution,nextCursor:res.data.data.length===50&&page<10?String(page+1):null})
  })
  app.get('/market/indicators/:kind',async c=>{
    const kind=c.req.param('kind')
    if(kind!=='sentiment' && kind!=='us-etf-flows') return c.json({error:'Invalid indicator'},400)
    const source=sources[kind]
    if(!source) return c.json({error:'Indicator unavailable',retryable:false},503)
    try {return c.json(await indicator(kind,source))}
    catch {return c.json({error:'Indicator unavailable',retryable:true},503)}
  })
  return app
}
