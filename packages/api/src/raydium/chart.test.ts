import test from 'node:test'
import assert from 'node:assert/strict'
import { createEarnRoutes } from '../earn/routes.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { COINGECKO_OHLCV_POLICY } from '../coingecko/policies.js'

const A='oHUAYU6sz3wbAJD29U7rYpiZsdgFauVig45btw9tKzV'
const B='Enfoa5Xdtirwa46xxa5LUVcQWe7EUb2pGzTjfvU7EBS1'
const S='So11111111111111111111111111111111111111112'
const R='4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'
const H=3600000, E=Date.UTC(2026,0,2), start=E-24*H
function row(id:string) {
  return { id, type:'Concentrated', programId:'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
    mintA:{address:S,decimals:9}, mintB:{address:R,decimals:6},
    config:{id:'HfERMT5DRA6C1TAqecrJQFpmkf3wsWTMncqnj3RDg5aw',tradeFeeRate:500,tickSpacing:10},
    feeRate:0.0005, price:11, tvl:3, day:{volume:1234,volumeFee:42} }
}
const bar=(t:number,v=7.25)=>[t/1000,2,8,1,4,v]
const candles=(rows:number[][],t=E,base=S,quote=R)=>({
  ok:true, stale:false, fetchedAt:t,
  data:{data:{id:'request-id',type:'ohlcv_request_response',attributes:{ohlcv_list:rows}},
    meta:{base:{address:base},quote:{address:quote}}}
})
function snapshot(){
  return {asOf:E, currentTick:0, liquidityRaw:'120',arrays:[
    {startTick:-1200,ticks:[]}, null,
    {startTick:0,ticks:[{tick:0,liquidityNet:'20'},{tick:20,liquidityNet:'-40'},{tick:70,liquidityNet:'-80'}]},
    {startTick:600,ticks:[]},{startTick:1200,ticks:[]}]}
}
function rig(){
  const s={now:E, ids:[] as string[], cg:[] as any[], depth:[] as string[],
    lookup:(id:string):unknown=>row(id),
    ohlcv:async ():Promise<any>=>candles([bar(start)]),
    read:async ():Promise<any>=>snapshot()}
  const api=createEarnRoutes(async input=>{
    const u=new URL(input instanceof Request?input.url:String(input))
    s.ids.push(u.pathname+u.search)
    return Response.json({success:true,data:[s.lookup(u.searchParams.get('ids')!)]})
  },()=>s.now,{chart:{
    coingecko:{get:async (path:string,q:any,policy:any)=>{
      s.cg.push({path,q,policy})
      return s.ohlcv()
    }},
    readDepth:async (pool:{address:string})=>{s.depth.push(pool.address);return s.read()}
  }})
  async function get(series='price',status=200,id=A,query='series='+series+'&window=24h'){
    const response=await api.request('/raydium/pools/'+id+'/chart?'+query)
    assert.equal(response.status,status,query)
    const body=await response.json() as any
    if(status!==200) assert.deepEqual(body,{error:status===400?'invalid_request':status===404?'not_found':'unavailable'})
    return body
  }
  return {get,s,api}
}

test('01 validation before IO',async()=>{
  const {get,s}=rig()
  for(const q of ['', 'series=price','window=24h','series=&window=24h','series=price&window=',
    'series=volume&window=7d','series=PRICE&window=24h','series=price&series=fees&window=24h',
    'series=price&window=24h&window=24h','series=fees&window=24h&cursor=x','series=fees&window=24h&fee=0'])
    await get('price',400,A,q)
  await get('price',400,'bad')
  assert.deepEqual([s.ids,s.cg,s.depth],[[],[],[]])
})

test('02 exact miss and wrong ID stop before reading a chart',async()=>{
  const {get,s}=rig()
  s.lookup=()=>null
  await get('volume',404)
  s.lookup=()=>row(B)
  await get('price',503)
  assert.deepEqual([s.cg,s.depth],[[],[]])
})

test('03 exact off-list lookup, reversed pair, UTC gaps, no padding',async()=>{
  const {get,s}=rig()
  s.ohlcv=async()=>candles([bar(E),bar(E-H),bar(start),bar(start-H)],E,R,S)
  const b=await get()
  assert.deepEqual(s.ids,['/pools/info/ids?ids='+A])
  assert.deepEqual(s.cg,[{path:'/onchain/networks/solana/pools/'+A+'/ohlcv/hour',
    q:{currency:'token',token:'base',aggregate:1,before_timestamp:E/1000-1,limit:24,include_empty_intervals:false},
    policy:COINGECKO_OHLCV_POLICY}])
  const points=Array.from({length:24},(_,i)=>({time:start+i*H,...(i===0||i===23?
    {open:'0.5',high:'1',low:'0.125',close:'0.25'}:{open:null,high:null,low:null,close:null})}))
  assert.deepEqual(b,{pool:A,asOf:E,unit:'quote_per_base',interval:'1h',coverage:'partial',points,attribution:COINGECKO_ATTRIBUTION})
  assert.equal(s.depth.length,0)
})

test('04 forward OHLC and independent USD volume with measured zero',async()=>{
  const {get,s}=rig()
  s.ohlcv=async()=>candles(Array.from({length:24},(_,i)=>bar(start+i*H,i?7.25:0)).reverse())
  const p=await get()
  assert.equal(p.coverage,'complete')
  assert.deepEqual(p.points[0],{time:start,open:'2',high:'8',low:'1',close:'4'})
  s.ohlcv=async()=>candles([bar(start,0),bar(start+2*H),bar(E,99)],E,R,S)
  const v=await get('volume')
  assert.equal(s.cg[1].q.currency,'usd')
  assert.deepEqual([v.coverage,v.unit,v.interval,v.attribution],['partial','USD','1h',COINGECKO_ATTRIBUTION])
  assert.deepEqual(v.points.slice(0,3),[{time:start,value:'0'},{time:start+H,value:null},{time:start+2*H,value:'7.25'}])
  assert.equal(v.points.length,24)
})

test('05 rolling fees, missing pool history, no observations',async()=>{
  const {get,s}=rig()
  const f=await get('fees')
  assert.deepEqual(f,{pool:A,asOf:E,interval:'1h',unit:'USD',coverage:'unavailable',
    points:Array.from({length:24},(_,i)=>({time:start+i*H,value:null}))})
  assert.deepEqual([s.cg,s.depth],[[],[]])
  s.ohlcv=async()=>({ok:false,reason:'not_found'})
  assert.equal((await get()).coverage,'unavailable')
  s.ohlcv=async()=>candles([])
  assert.equal((await get('volume')).coverage,'unavailable')
})

test('06 stale, corrupt and transient failures allow explicit retry',async()=>{
  const {get,s}=rig()
  for(const result of [{ok:false,reason:'timeout'}, {ok:false,reason:'rate_limited'},
    {ok:false,reason:'not_configured'}, {...candles([]),stale:true},
    candles([bar(start)],E,S,B),candles([bar(start),bar(start,99)]),
    candles([[start/1000,2,1,0,4,1]]),candles([bar(start+1000)])]){
    s.ohlcv=async()=>result
    await get('price',503)
  }
  s.ohlcv=async()=>candles([bar(start)])
  assert.equal((await get()).points[0].close,'4')
})

test('07 price failure leaves depth readable, left hole stops traversal',async()=>{
  const {get,s}=rig()
  s.ohlcv=async()=>({ok:false,reason:'upstream_error'})
  await get('price',503)
  assert.deepEqual(await get('liquidity'),{pool:A,asOf:E,unit:'liquidity_raw',interval:'snapshot',
    coverage:'partial',points:[],bounds:{lowerTick:0,upperTick:1800},depth:[
      {lowerTick:0,upperTick:20,liquidityRaw:'120'},
      {lowerTick:20,upperTick:70,liquidityRaw:'80'},
      {lowerTick:70,upperTick:1800,liquidityRaw:'0'}]})
  assert.deepEqual(s.depth,[A])
  assert.equal(s.cg.length,1)
})

test('08 cross current boundary down once, signed net on both sides and right gap',async()=>{
  const {get,s}=rig()
  const d=snapshot()
  d.arrays[1]={startTick:-600,ticks:[{tick:-20,liquidityNet:'30'}]}
  d.arrays[3]=null
  s.read=async()=>d
  const b=await get('liquidity')
  assert.deepEqual(b.bounds,{lowerTick:-1200,upperTick:600})
  assert.equal(b.coverage,'partial')
  assert.deepEqual(b.depth.map((x:any)=>[x.lowerTick,x.upperTick,x.liquidityRaw]),
    [[-1200,-20,'70'],[-20,0,'100'],[0,20,'120'],[20,70,'80'],[70,600,'0']])
})

test('09 no current array versus corrupt state',async()=>{
  const {get,s}=rig()
  const d=snapshot()
  d.arrays[2]=null
  s.read=async()=>d
  assert.deepEqual(await get('liquidity'),{pool:A,asOf:E,interval:'snapshot',unit:'liquidity_raw',
    coverage:'unavailable',points:[],depth:[],bounds:null})
  s.read=async()=>({...snapshot(),liquidityRaw:'1'})
  await get('liquidity',503)
})

test('10 coalesce identical calls, keep same-fee pools apart, expire exactly',async()=>{
  const {get,s}=rig()
  const [a,b,c]=await Promise.all([get(),get(),get('price',200,B)])
  assert.deepEqual(a,b)
  assert.deepEqual([a.pool,c.pool,s.cg.length],[A,B,2])
  s.now+=59999
  await get()
  assert.equal(s.cg.length,2)
  s.now++
  s.ohlcv=async()=>candles([bar(start)],s.now)
  assert.equal((await get()).asOf,s.now)
  assert.equal(s.cg.length,3)
})

test('11 a late response cannot overwrite the next UTC window',async()=>{
  const {get,s}=rig()
  s.now=E-1
  let release!:()=>void, started!:()=>void
  const wait=new Promise<void>(r=>{release=r})
  const called=new Promise<void>(r=>{started=r})
  s.ohlcv=async()=>{started();await wait;return candles([bar(start-H)],E-1)}
  const prior=get()
  await Promise.race([called,prior.then(()=>assert.fail("missing provider call"))])
  s.now=E
  s.ohlcv=async()=>candles([bar(E-H)],E)
  const current=await get()
  release()
  assert.equal((await prior).points[0].time,start-H)
  assert.equal(current.points[0].time,start)
  assert.deepEqual(await get(),current)
  assert.equal(s.cg.length,2)
})

test('12 known detail response survives chart success and failure',async()=>{
  const {get,s,api}=rig()
  const detail=async()=>await (await api.request('/raydium/pools/'+A+'?window=24h')).json() as any
  const baseline=await detail()
  assert.deepEqual(Object.keys(baseline).sort(),['fetchedAt','items','stale'])
  assert.equal(baseline.items[0].feesUsd,42)
  assert.equal(baseline.items[0].asset.address,S)
  await get()
  s.read=async()=>{throw Error('RPC')}
  await get('liquidity',503)
  assert.deepEqual(await detail(),baseline)
  assert.equal(s.ids.length,1)
})

test('13 contiguous arrays with a negative current tick preserve unsigned precision',async()=>{
  const {get,s}=rig()
  s.read=async()=>({asOf:E,currentTick:-1,liquidityRaw:'9007199254740993',
    arrays:[-1800,-1200,-600,0,600].map(startTick=>({startTick,ticks:[]}))})
  const b=await get('liquidity')
  assert.equal(b.coverage,'complete')
  assert.deepEqual(b.depth,[{lowerTick:-1800,upperTick:1200,liquidityRaw:'9007199254740993'}])
})

test('14 the original discovery route already returns the agreed detail envelope',async()=>{
  const {api,s}=rig()
  const r=await api.request('/raydium/pools/'+A+'?window=24h')
  const b=await r.json() as any
  assert.deepEqual([r.status,b.fetchedAt,b.stale,b.items[0].address,b.items[0].feesUsd],[200,E,false,A,42])
  assert.deepEqual([s.ids,s.cg,s.depth],[['/pools/info/ids?ids='+A],[],[]])
})
