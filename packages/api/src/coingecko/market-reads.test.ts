import test from 'node:test'
import assert from 'node:assert/strict'
import { SOL_MINT, SOL_POOL, type TimelineUpdate } from '@myboon/shared/latest-updates'
import { createMarketReadRoutes } from './market-routes.js'
import { HOUR, iso, USDC_MINT } from './market-reads.js'
import type { CoingeckoClient } from './client.js'

const now = Date.UTC(2026,11,12,12)
const time = (offset:number) => now + offset*HOUR
const row = (offset:number) => [time(offset),1,2,3,10+offset]
const update = {publishedAt:iso(time(-1.5)),assets:[{
  assetKey:'bitcoin',instrumentId:'coin:bitcoin',chart:{from:iso(time(-4)),to:iso(time(-2))}
}]} as TimelineUpdate
function fixture(data:unknown) {
  const paths:string[] = []
  const client:CoingeckoClient = {async get<T>(path:string) {
    paths.push(path)
    return {ok:true,data:data as T,fetchedAt:now,stale:false}
  }}
  const app = createMarketReadRoutes({client,supabaseUrl:'https://example.test',serviceRoleKey:'fake',
    now:()=>now,loadUpdate:async id=>id==='live' ? update : null})
  return {paths,request:(url:string)=>app.request(url)}
}
const replay = '/market/history?updateId=live&assetKey=bitcoin&view='
test('published window stays frozen, since uses a separate closed baseline',async()=>{
  const {request}=fixture([row(0),row(-1),row(-2),row(-3)])
  const at = await (await request(replay+'at')).json()
  assert.deepEqual(at.points.map((r:{close:number})=>r.close),[7,8])
  assert.equal(at.baseline,undefined)
  const since = await (await request(replay+'since')).json()
  assert.deepEqual(since.baseline,{time:iso(time(-2)),close:8})
  assert.deepEqual(since.points.map((r:{close:number})=>r.close),[9,10])
  assert.equal(since.attribution,'Data by Coingecko API')
})
test('disallowed selectors, unpublished and unapproved assets never call provider',async()=>{
  const {request,paths} = fixture([])
  assert.equal((await request(replay+'at&currency=USD')).status,400)
  assert.equal((await request(replay+'x')).status,400)
  assert.equal((await request(replay.replace('live','private')+'at')).status,404)
  assert.equal((await request(replay.replace('bitcoin','ethereum')+'at')).status,404)
  assert.equal((await request('/latest-updates/live/activity?assetId=bitcoin&view=unknown')).status,400)
  assert.equal((await request('/market/snapshots?assets=bitcoin,../bad')).status,400)
  assert.deepEqual(paths,[])
})
test('gaps, duplicates and missing baselines prevent Replay',async()=>{
  for(const data of [[row(-2),row(0)],[row(-2),row(-1),row(-1),row(0)],[row(-1),row(0)]]) {
    assert.equal((await fixture(data).request(replay+'since')).status,404)
  }
})
test('pool orientation must match reviewed addresses, candles labelled by close',async()=>{
  const data = {data:{attributes:{ohlcv_list:[[time(-1)/1000,1,2,3,4,5]]}},
    meta:{base:{address:SOL_MINT},quote:{address:USDC_MINT}}}
  const url = '/market/history?instrument=solana:pool:'+SOL_POOL+'&currency=quote&interval=1h&from='+iso(time(-1))+'&to='+iso(now)
  const body = await (await fixture(data).request(url)).json()
  assert.deepEqual(body.points,[{time:iso(now),close:4,volume:5}])
  assert.equal(body.quoteAddress,USDC_MINT)
  data.meta.base.address=USDC_MINT
  assert.equal((await fixture(data).request(url)).status,404)
})
test('snapshot preserves request order and stale prices are suppressed',async()=>{
  const body = await (await fixture([{id:'bitcoin',last_updated:iso(time(-1)),current_price:10},
    {id:'ethereum',last_updated:iso(now),current_price:4}]).request('/market/snapshots?assets=ethereum,bitcoin')).json()
  assert.deepEqual(body.items.map((r:{priceUsd:number|null})=>r.priceUsd),[4,null])
  assert.equal(body.partial,true)
})
