import { randomUUID } from 'node:crypto'
import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { identify, supportsLiquidity } from '../activity-engine/discovery.js'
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
function quantity(value?:string|null) {
  if(typeof value==='string' && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value)))
    return value
}
function pools(res:CoingeckoResult<CoingeckoPoolsListResponse>,scope:string,page:number,ranked=false) {
  if(!res.ok||res.stale||!Number.isFinite(res.fetchedAt)||!Array.isArray(res.data?.data)) return null
  const seen=new Set<string>()
  const items=res.data.data.flatMap(p=>{
    const a=p?.attributes, r=p?.relationships
    if(!a || typeof p?.id !== 'string') return []
    const network=r?.network?.data?.id??p.id.split('_')[0]
    const pool=a?.address,base=r?.base_token?.data?.id,quote=r?.quote_token?.data?.id
    if(typeof network!=='string' || !network || (scope==='solana' && network!=='solana') || typeof pool!=='string' || !pool ||
        p.id!==network+'_'+pool || typeof base!=='string' || typeof quote!=='string' || base===quote ||
        base.length<=network.length+1 || quote.length<=network.length+1 ||
        !base.startsWith(network+'_') || !quote.startsWith(network+'_') || (network==='solana'&&!identify(p,0))) return []
    const poolId=network+':'+pool
    if(seen.has(poolId)) return []
    seen.add(poolId)
    // Trending search is zero-based. Preserve gaps when pools are filtered out.
    const index=ranked?a.trending_rank:undefined
    const rank=typeof index==='number'&&Number.isSafeInteger(index)&&index>=0&&index<Number.MAX_SAFE_INTEGER
      ? index+1 : undefined
    return [{poolId,pool,base:base.slice(network.length+1),quote:quote.slice(network.length+1),network,
      name:typeof a.name==='string'?a.name:typeof a.pool_name==='string'?a.pool_name:pool,
      venue:typeof r?.dex?.data?.id==='string'?r.dex.data.id:undefined,
      createdAt:typeof a.pool_created_at==='string' && Date.parse(a.pool_created_at)<=res.fetchedAt?a.pool_created_at:undefined,
      rank,rankAt:rank===undefined?undefined:iso(res.fetchedAt),
      liquidityUsd:parseDecimal(quantity(a.reserve_in_usd)),volumeUsd:parseDecimal(quantity(a.volume_usd?.h24??a.h24_volume_usd)),period:'24h'}]
  })
  return {scope,asOf:iso(res.fetchedAt),attribution,items,coverage:'sample',
    nextCursor:!ranked&&res.data.data.length===20&&page<10?String(page+1):null}
}
type Pair = {base:string, quote:string}
type Continuation = Pair & {pool:string, eventId?:string, expires:number, cursors:string[]}

function retainedPair(event:ActivityEvent|null|undefined, pool:string):Pair|undefined {
  if(!event || !['discovery','liquidity'].includes(event.kind) || event.pool!==pool ||
     !supportsLiquidity(event.dex)) return
  const {mint:base,quoteMint:quote}=event
  if(base && quote && validMint(base) && validMint(quote) && base!==quote && pool!==base && pool!==quote)
    return {base,quote}
}

export function discoveryRoutes(client:CoingeckoClient, sources:Partial<Record<'sentiment'|'us-etf-flows',IndicatorSource>>={},
  detail?: (id:string)=>ActivityEvent|null|undefined) {
  const app=new Hono()
  // Scope event reads to recently displayed, explicitly supported venues.
  const verified=new Map<string,Pair & {expires:number}>()
  const continuations=new Map<string,Continuation>()
  function remember(body:ReturnType<typeof pools>){
    if(!body) return
    for(const item of body.items) {
      if(item.network!=='solana') continue
      verified.delete(item.pool)
      if(!supportsLiquidity(item.venue)) continue
      verified.set(item.pool,{base:item.base,quote:item.quote,expires:Date.now()+300000})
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
    const {cursor,eventId}=c.req.query()
    const unsupported={scope:network,coverage:'unsupported',items:[],nextCursor:null,attribution}
    const invalid={error:'Invalid discovery request'}
    if(network!=='solana') return c.json(unsupported)
    if(!validMint(pool)||(eventId!==undefined && (!eventId||eventId.length>256))) return c.json(invalid,400)

    // Only forward cursors issued for this exact selection, including on retries.
    const now=Date.now()
    const previous=cursor===undefined?undefined:continuations.get(cursor)
    if(cursor!==undefined && (!previous||previous.expires<=now||previous.pool!==pool||previous.eventId!==eventId))
      return c.json(invalid,400)
    const cached=verified.get(pool)
    const pair=eventId ? retainedPair(detail?.(eventId),pool) : cached && cached.expires>now ? cached : undefined
    if(!pair) return c.json(unsupported)
    if(previous && (pair.base!==previous.base||pair.quote!==previous.quote)) return c.json(invalid,400)
    const cursors=previous?.cursors??[]
    const res=await getPoolLiquidityEvents(client,network,pool,{cursor:cursors.at(-1),perPage:20})
    if(!res.ok && res.status===400 && previous) return c.json(invalid,400)
    if(!res.ok && (res.status===400||res.reason==='plan_required'||res.reason==='not_found')) return c.json(unsupported)
    if(!res.ok||res.stale||!Number.isFinite(res.fetchedAt)||!Array.isArray(res.data?.data))
      return c.json({error:'Discovery unavailable'},503)
    const ids=new Set<string>()
    const items=res.data.data.flatMap(e=>{
      const a=e?.attributes
      if(typeof e?.id!=='string'||!e.id.trim()||ids.has(e.id)||typeof a?.block_timestamp!=='string'||
        !(Date.parse(a.block_timestamp)<=res.fetchedAt)||a.base_token_address!==pair.base||
        a.quote_token_address!==pair.quote||(a.kind!=='add'&&a.kind!=='remove')) return []
      ids.add(e.id)
      return [{id:e.id,kind:a.kind,observedAt:a.block_timestamp,volumeUsd:parseDecimal(quantity(a.volume_in_usd)),
        amounts:[{mint:pair.base,amount:quantity(a.base_token_amount)},{mint:pair.quote,amount:quantity(a.quote_token_amount)}]}]
    })
    const next=res.data.meta?.next_cursor
    let nextCursor:string|null=null
    if(typeof next==='string' && next.trim() && next.length<=512 && !cursors.includes(next) && cursors.length<9){
      nextCursor=randomUUID()
      continuations.set(nextCursor,{...pair,pool,eventId,expires:now+300000,cursors:[...cursors,next]})
      if(continuations.size>500) continuations.delete(continuations.keys().next().value!)
    }
    const partial=items.length!==res.data.data.length||(next!==null && !nextCursor)
    return c.json({scope:network,coverage:partial?'partial':'page',items,
      asOf:iso(res.fetchedAt),nextCursor,attribution})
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
      const body=pools(await getCategoryPools(client,categoryId,{page,sort:'h24_volume_usd_desc'}),'solana',page)
      remember(body)
      if(!body) return c.json({error:'Activity data unavailable'},503)
      return c.json({...body,period:'24h',network:body.scope,categories:[],constituents:body.items})
    }
    const res=await getCategories(client,{page})
    if(!res.ok||res.stale||!Number.isFinite(res.fetchedAt)||!Array.isArray(res.data?.data)) return c.json({error:'Activity data unavailable'},503)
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
