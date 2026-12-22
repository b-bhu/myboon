import test from 'node:test'
import assert from 'node:assert/strict'
import { SOL_MINT, SOL_POOL, type TimelineUpdate } from '@myboon/shared/latest-updates'
import { createMarketReadRoutes } from './market-routes.js'
import { HOUR, iso, USDC_MINT } from './market-reads.js'
import { createCoingeckoClient, type CoingeckoClient } from './client.js'
import { loadTimelineUpdate } from '../latest-updates/timeline.js'
import type { MarketHistory, ReplayActivity } from '@myboon/shared/market-data'

const now = Date.UTC(2026,11,12,12)
const time = (offset:number) => now + offset*HOUR
const row = (offset:number) => [time(offset),1,2,3,10+offset]
const update = {publishedAt:iso(time(-1.5)),assets:[{
  assetKey:'bitcoin',instrumentId:'coin:bitcoin',chart:{from:iso(time(-4)),to:iso(time(-2)),currency:'USD',interval:'1h'}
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
  const {request}=fixture([row(0),row(-1),row(-2),row(-3),row(-4)])
  const at = await (await request(replay+'at')).json()
  assert.deepEqual(at.points.map((r:{close:number})=>r.close),[7,8])
  assert.equal(at.baseline,undefined)
  assert.deepEqual(at.opening,{time:iso(time(-4)),close:6})
  const since = await (await request(replay+'since')).json()
  assert.deepEqual(since.baseline,{time:iso(time(-2)),close:8})
  assert.deepEqual(since.points.map((r:{close:number})=>r.close),[9,10])
  assert.equal(since.attribution,'Data by Coingecko API')
})
test('disallowed selectors, unpublished and unapproved assets never call provider',async()=>{
  const {request,paths} = fixture([])
  assert.equal((await request(replay+'at&currency=USD')).status,400)
  assert.equal((await request(replay+'at&view=since')).status,400)
  assert.equal((await request('/market/history?instrument=coin:bitcoin&from=2026-02-30T12:00:00Z&to=2026-03-03T12:00:00Z&interval=1h&currency=USD')).status,400)
  assert.equal((await request(replay+'x')).status,400)
  assert.equal((await request(replay.replace('live','private')+'at')).status,404)
  assert.equal((await request(replay.replace('bitcoin','ethereum')+'at')).status,404)
  assert.equal((await request('/latest-updates/live/activity?assetId=bitcoin&view=unknown')).status,400)
  assert.equal((await request('/market/snapshots?assets=bitcoin,../bad')).status,400)
  assert.deepEqual(paths,[])
})
test('gaps, duplicates and missing baselines prevent Replay',async()=>{
  assert.equal((await fixture([row(-3),row(-2)]).request(replay+'at')).status,404)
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

const publicId = '926c080d-627a-4574-9bc2-df9473a7a4fa'
const historyUrl = (asset:string, view='at') => '/market/history?updateId='+publicId+'&assetKey='+asset+'&view='+view
const activityUrl = (asset:string, view='at') => '/latest-updates/'+publicId+'/activity?assetId='+asset+'&view='+view
function publicFixture(respond: (url:URL)=>Response, clock = ()=>time(0.5)) {
  const calls:URL[] = []
  const client = createCoingeckoClient({
    apiBase:'https://example.test', apiKey:'secret', rpm:30, now:clock,
    fetchImpl:async input=>{
      const url = new URL(String(input))
      calls.push(url)
      return respond(url)
    },
  })
  const approved = [
    {asset_key:'bitcoin',instrument_id:'coin:bitcoin',context_kind:'market',price_window_hours:24,price_window_ends_at:iso(time(-2))},
    {asset_key:'solana',instrument_id:'solana:pool:'+SOL_POOL,context_kind:'evidence',price_window_hours:3,price_window_ends_at:iso(time(-4))},
  ]
  const app = createMarketReadRoutes({client, supabaseUrl:'https://example.test',serviceRoleKey:'fake', now:clock,
    loadUpdate:id=>loadTimelineUpdate(async <T>()=>[{
      id:publicId, headline:'Orca SOL/USDC pool liquidity falls', published_at:iso(time(-1.5)), approved_assets:approved,
    } as T],id)})
  return {calls, approved, request:(url:string)=>app.request(url)}
}

test('global market window freezes 24 UTC closes across midnight and coalesces detail and activity',async()=>{
  const {calls,request} = publicFixture(()=>Response.json(
    Array.from({length:27},(_,i)=>[time(-26+i),100,120,90,90+i])))
  const [first,detail,activity] = await Promise.all([
    request(historyUrl('bitcoin')), request(historyUrl('bitcoin')), request(activityUrl('bitcoin')),
  ])
  const prices = await first.json() as MarketHistory
  assert.deepEqual(await detail.json(),prices)
  assert.equal(prices.instrument,'coin:bitcoin')
  assert.equal(prices.currency,'USD')
  assert.equal(prices.interval,'1h')
  assert.equal(prices.attribution,'Data by Coingecko API')
  assert.equal(prices.from,iso(time(-26)))
  assert.equal(prices.to,iso(time(-2)))
  assert.deepEqual(prices.opening,{time:iso(time(-26)),close:90})
  assert.deepEqual(prices.points,Array.from({length:24},(_,i)=>({time:iso(time(-25+i)),close:91+i,volume:null})))
  const flow = await activity.json() as ReplayActivity
  assert.equal(flow.buckets.length,24)
  assert.ok(flow.buckets.every(b=>b.coverage==='unavailable' && b.volumeUsd===null && b.tradeCount===null))
  assert.equal((await request(historyUrl('bitcoin'))).status,200)
  assert.deepEqual(calls.map(url=>url.pathname),['/coins/bitcoin/ohlc/range'])
  assert.deepEqual(Object.fromEntries(calls[0].searchParams),{
    interval:'hourly',vs_currency:'usd',from:String(time(-27)/1000),to:String(time(-2)/1000),
  })
})

test('Orca evidence stays separate from the publication baseline and excludes open candles and pre-publication volume',async()=>{
  const pool = '/onchain/networks/solana/pools/'+SOL_POOL
  const {calls,request} = publicFixture(url=>url.pathname.endsWith('trades/range')
    ? Response.json({data:[],meta:{next_cursor:'unfinished'}})
    : Response.json({meta:{base:{address:SOL_MINT},quote:{address:USDC_MINT}},
      data:{attributes:{ohlcv_list:Array.from({length:9},(_,i)=>[time(-i)/1000,10,20,1,20-i,i===6?null:i])}}}))
  const at = await (await request(historyUrl('solana'))).json() as MarketHistory
  assert.equal(at.instrument,'solana:pool:'+SOL_POOL)
  assert.deepEqual(at.opening,{time:iso(time(-7)),close:12})
  assert.deepEqual(at.points,[
    {time:iso(time(-6)),close:13,volume:7},
    {time:iso(time(-5)),close:14,volume:null},
    {time:iso(time(-4)),close:15,volume:5},
  ])
  const since = await (await request(historyUrl('solana','since'))).json() as MarketHistory
  assert.equal(since.instrument,at.instrument)
  assert.deepEqual(since.baseline,{time:iso(time(-2)),close:17})
  assert.deepEqual(since.points,[{time:iso(time(-1)),close:18,volume:null},{time:iso(now),close:19,volume:1}])
  const flow = await (await request(activityUrl('solana','since'))).json() as ReplayActivity
  assert.deepEqual(flow.buckets.map(b=>[b.endUtc,b.volumeUsd,b.tradeCount]),[[iso(time(-1)),null,null],[iso(now),1,null]])
  assert.deepEqual(calls.map(url=>url.pathname),[pool+'/ohlcv/hour',pool+'/ohlcv/hour',pool+'/trades/range',pool+'/trades/range'])
  assert.deepEqual(Object.fromEntries(calls[1].searchParams),{
    currency:'usd',token:'base',include_empty_intervals:'false',limit:'3',before_timestamp:String(now/1000-1),
  })
  for (const url of calls.slice(2)) {
    assert.equal(url.searchParams.get('from'),String(time(-1.5)/1000))
    assert.equal(url.searchParams.get('to'),String(now/1000))
  }
  assert.equal(calls[3].searchParams.get('cursor'),'unfinished')
})

test('SOL spot uses the global USD series for both views',async()=>{
  const {calls,request,approved} = publicFixture(()=>Response.json(Array.from({length:9},(_,i)=>row(-i))))
  approved[1].instrument_id = 'coin:solana'
  for (const view of ['at','since']) {
    const response = await request(historyUrl('solana', view))
    assert.equal(response.status,200)
    assert.equal((await response.json()).instrument,'coin:solana')
  }
  assert.deepEqual(calls.map(u=>u.pathname),['/coins/solana/ohlc/range','/coins/solana/ohlc/range'])
})

test('unverified venue and shifted market window block both views before provider work',async()=>{
  const {calls,request,approved} = publicFixture(()=>Response.json([]))
  approved[1].instrument_id = 'solana:pool:'+SOL_MINT
  approved[0].price_window_ends_at = iso(time(-3))
  for(const asset of ['solana','bitcoin']) {
    assert.equal((await request(historyUrl(asset))).status,404)
    assert.equal((await request(historyUrl(asset,'since'))).status,404)
    assert.equal((await request(activityUrl(asset))).status,404)
  }
  assert.equal(calls.length,0)
})

test('unsupported HYPE and temporary failure never substitute a different product or expose provider errors',async()=>{
  for(const status of [404,502]) {
    const {request,approved,calls} = publicFixture(()=>new Response('secret',{status}))
    Object.assign(approved[0],{asset_key:'hyperliquid',instrument_id:'coin:hyperliquid'})
    const result = await request(historyUrl('hyperliquid'))
    assert.equal(result.status,status===404 ? 404 : 503)
    assert.deepEqual(await result.json(),{error:status===404 ? 'market_unavailable' : 'market_retry'})
    assert.deepEqual(calls.map(u=>u.pathname),['/coins/hyperliquid/ohlc/range'])
  }
})

test('a missing token price feed leaves the successful global snapshot usable',async()=>{
  const {request} = publicFixture(url=>url.pathname==='/coins/markets'
    ? Response.json([{id:'bitcoin',last_updated:iso(time(0.5)),current_price:94,total_volume:360}])
    : new Response('unavailable',{status:502}))
  const response = await request('/market/snapshots?assets=bitcoin,'+SOL_MINT)
  assert.equal(response.status,200)
  const data = await response.json()
  assert.equal(data.partial,true)
  assert.equal(data.items[0].priceUsd,94)
  assert.equal(data.items[1].priceUsd,null)
  assert.equal(data.items[1].stale,true)
})

test('neither a stale cached page nor a close older than the publication hour can anchor Since',async()=>{
  for (const stale of [true,false]) {
    const client:CoingeckoClient = {async get<T>() {
      const data = [row(stale ? -2 : -3),row(-1),row(0)]
      return {ok:true, data:data as T, stale, fetchedAt:now}
    }}
    const app = createMarketReadRoutes({client,supabaseUrl:'https://example.test',serviceRoleKey:'fake',
      now:()=>now,loadUpdate:async()=>update})
    assert.equal((await app.request(replay+'since')).status,stale ? 503 : 404)
  }
})

const allSol = '/market/history?instrument=coin%3Asolana&currency=USD&range=all'
const midnight = Date.UTC(2026,11,12)
const day = 24 * HOUR

test('All shares one bounded daily read, preserves fetch time and rolls over at UTC midnight',async()=>{
  let clock = midnight + day - 1000
  const {calls,request} = publicFixture(()=>Response.json({
    prices:[[midnight,20],[midnight-day,10],[midnight,20],[midnight+1,30],[midnight+day,40]],
    total_volumes:[[midnight,100]],
  }),()=>clock)
  const expected = {
    instrument:'coin:solana', currency:'USD', interval:'1d', attribution:'Data by Coingecko API',
    from:iso(midnight-2*day), to:iso(midnight), asOf:iso(clock), coverage:'complete',
    points:[{time:iso(midnight-day),close:10,volume:null},{time:iso(midnight),close:20,volume:null}],
  }
  for (const response of await Promise.all([request(allSol),request(allSol)])) {
    assert.equal(response.status,200)
    assert.deepEqual(await response.json(),expected)
  }
  clock += 500
  assert.deepEqual(await (await request(allSol)).json(),expected)
  assert.equal(calls.length,1)
  assert.equal(calls[0].pathname,'/coins/solana/market_chart/range')
  assert.deepEqual(Object.fromEntries(calls[0].searchParams),{
    vs_currency:'usd',interval:'daily',from:'1577836800',to:String(midnight/1000),
  })
  clock += 500
  const next = await (await request(allSol)).json() as MarketHistory
  assert.equal(calls.length,2)
  assert.equal(calls[1].searchParams.get('to'),String(clock/1000))
  assert.equal(next.to,iso(clock))
  assert.equal(next.points.at(-1)?.close,40)
})

test('All retains sparse and single observations without filling gaps or extending endpoints',async()=>{
  const first = Date.UTC(2020,3,12)
  const invalid = [null,[],[midnight,0],[midnight,-1],[midnight,'1'],[midnight,Infinity],
    [midnight-1,1],[midnight+day,1],[Date.UTC(2019,11,31),1],['0',1]]
  for (const prices of [[[first,1],[midnight,2]],[[midnight-day,3]]]) {
    const response = await fixture({prices:[...invalid,...prices]}).request(allSol)
    const body = await response.json() as MarketHistory
    assert.equal(body.coverage,'partial')
    assert.equal(body.from,iso(prices[0][0]-day))
    assert.equal(body.to,iso(midnight))
    assert.deepEqual(body.points,prices.map(([at,close])=>({time:iso(at),close,volume:null})))
  }
  for (const data of [null,{}, {prices:{}},{prices:[]},{prices:invalid},{prices:[[first,1],[first,2]]}]) {
    const response = await fixture(data).request(allSol)
    assert.equal(response.status,404)
    assert.deepEqual(await response.json(),{error:'market_unavailable'})
  }
})

test('All rejects stale fallback and hides provider failures, then recovers',async()=>{
  let clock = now
  let fail = false
  const {request} = publicFixture(()=>fail ? new Response('provider details',{status:500})
    : Response.json({prices:[[midnight,12]]}),()=>clock)
  assert.equal((await request(allSol)).status,200)
  clock += 61_000
  fail = true
  const response = await request(allSol)
  assert.equal(response.status,503)
  assert.deepEqual(await response.json(),{error:'market_retry'})
  fail = false
  assert.equal((await request(allSol)).status,200)
})

test('All rejects mixed, missing, duplicate and unsupported selectors before upstream reads',async()=>{
  const {request,paths} = fixture({})
  for (const url of [
    ...['interval=1d','from=','to=','updateId=live','wallet=x','range=all','currency=USD','instrument=coin:solana']
      .map(extra=>allSol+'&'+extra),
    allSol.replace('solana','bitcoin'),allSol.replace('USD','quote'),allSol.replace('all','max'),
    allSol.replace('&currency=USD',''),allSol.replace('instrument=coin%3Asolana&',''),allSol.replace('&range=all',''),
  ]) {
    const response = await request(url)
    assert.equal(response.status,400,url)
    assert.deepEqual(await response.json(),{error:'invalid_market_request'})
  }
  assert.deepEqual(paths,[])
})

test('finite SOL windows retain every comparison close across overlapping OHLC boundaries',async()=>{
  for (const [interval,count] of [['1h',25],['1h',169],['1h',721],['1d',91],['1d',366]] as const) {
    const step = interval === '1h' ? HOUR : day
    const to = interval === '1h' ? now : midnight
    const from = to - count*step
    const rows = Array.from({length:count+1},(_,i)=>[from+i*step,1,2,3,i+1])
    const {request,calls} = publicFixture(url=>{
      const left = Number(url.searchParams.get('from'))*1000
      const right = Number(url.searchParams.get('to'))*1000
      return Response.json(rows.filter(([at])=>at>=left && at<=right))
    })
    const response = await request('/market/history?instrument=coin:solana&currency=USD&interval='+interval+
      '&from='+iso(from)+'&to='+iso(to))
    const body = await response.json() as MarketHistory
    assert.equal(body.coverage,'complete')
    assert.deepEqual(body.points,rows.slice(1).map(row=>({time:iso(row[0]),close:row[4],volume:null})))
    assert.equal(calls.length,count===366 ? 3 : 1)
    for (const url of calls) {
      assert.equal(url.pathname,'/coins/solana/ohlc/range')
      assert.equal(url.searchParams.get('interval'),interval==='1h' ? 'hourly' : 'daily')
    }
  }
})
