import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEarnRoutes } from '../earn/routes.js'

const base = '/raydium/pools'
const s = 'So11111111111111111111111111111111111111112'
const r = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const pair = '?mintA=' + s + '&mintB=' + r
const A = 'oHUAYU6sz3wbAJD29U7rYpiZsdgFauVig45btw9tKzV'
const B = 'Enfoa5Xdtirwa46xxa5LUVcQWe7EUb2pGzTjfvU7EBS1'
const C = '8GKgXyJhnWoWyvehznmR1fb8nyDa4yTNUG5irrTB3C6r'
const D = '2AXXcN6oN9bBT5owwmTH53C7QHUXvhLeu718Kqt8rvY2'
// Synthetic values. Real address and envelope shapes. Never send these fixtures upstream.
function row(id: string, tvl = 125000, ppm = 2500) {
  return { id, type:'Concentrated', programId:'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
    mintA:{address:s,decimals:9,symbol:'WSOL'},mintB:{address:r,decimals:6,symbol:'RAY'},
    config:{id:ppm===500?'HfERMT5DRA6C1TAqecrJQFpmkf3wsWTMncqnj3RDg5aw':'E64NGkDLLCdQ2yFNPcavaKptrEgmiQaNykUuLC1Qgwyp',
      tradeFeeRate:ppm,tickSpacing:ppm===500?10:60},
    feeRate:ppm/1000000,price:28,tvl,day:{volume:8000,volumeFee:20},
    hasDynamicFee:id===A, farmOngoingCount:id===B?1:0 }
}
const fixture = () => [[row(A),row(C,40000,500)],[row(B,200000),row(D,150000,500)]]
function rig(pages: unknown[][] = fixture()) {
  const state = {time:1000, throttle:0, failPage:0, calls:[] as URL[], pages,
    ids:[row(B,200000)] as unknown[]}
  const api = createEarnRoutes(async input => {
    const u = new URL(input instanceof Request ? input.url : String(input))
    state.calls.push(u)
    const page = Number(u.searchParams.get('page') || 1)
    if (state.throttle) return new Response(null,{status:429,headers:{'Retry-After':'5'}})
    if (state.failPage===page) return new Response(null,{status:503})
    if (u.pathname==='/pools/info/ids') return Response.json({success:true,data:state.ids})
    if (!['/pools/info/mint','/pools/info/list'].includes(u.pathname)) return new Response(null,{status:500})
    const data = state.pages[page-1] || []
    return Response.json({success:true,data:{data,count:data.length,hasNextPage:page<state.pages.length}})
  },()=>state.time)
  async function get(path:string, status=200) {
    const res=await api.request(base+path)
    assert.equal(res.status,status,path)
    const out=await res.json() as any
    if (status!==200) assert.equal(out.error, status===400?'invalid_request':status===404?'not_found':'unavailable')
    return out
  }
  return {state,get}
}
const addresses = (out:any):string[] => out.items.map((x:any)=>x.address)

test('01 legacy list preserves required numbers and envelope',async()=>{
  const legacy={...row(A),mintB:{address:usdc,decimals:6,symbol:'USDC'}}
  const out=await rig([[legacy]]).get('')
  assert.deepEqual(Object.keys(out).sort(),['fetchedAt','items','stale'])
  assert.deepEqual(addresses(out),[A])
  assert.equal(out.items[0].volume24hUsd,8000)
})
test('02 later page, same-fee identities, floor-only tier count',async()=>{
  const {get}=rig()
  const floor=pair+'&minTvl=100000'
  const out=await get(floor+'&fee=0.0025')
  assert.deepEqual(addresses(out),[B,A])
  assert.deepEqual(out.items.map((x:any)=>x.tierCount),[3,3])
  assert.equal(out.coverage,'complete')
  assert.equal(out.nextCursor,null)
  assert.deepEqual(addresses(await get(floor)),[B,D,A])
  assert.deepEqual(addresses(await get(pair)),[B,D,A,C])
  assert.deepEqual(addresses(await get(floor+'&fee=0.0025&fee=0.0005&rewards=true')),[B])
})
test('03 normalized pair shares one simultaneous upstream traversal',async()=>{
  const {get,state}=rig()
  const [a,b]=await Promise.all([get(pair),get('?mintA='+r+'&mintB='+s)])
  assert.deepEqual(addresses(a),[B,D,A,C])
  assert.deepEqual(a,b)
  assert.deepEqual(state.calls.map(u=>[u.pathname,u.searchParams.get('page')]),[['/pools/info/mint','1'],['/pools/info/mint','2']])
  assert.deepEqual(['mint1','mint2'].map(k=>state.calls[0].searchParams.get(k)).sort(),[r,s].sort())
})
test('04 cold detail uses ID and rejects wrong, missing or ambiguous targets',async()=>{
  const {state,get}=rig()
  assert.deepEqual(addresses(await get('/'+B)),[B])
  assert.ok(state.calls.some(u=>u.pathname==='/pools/info/ids'&&u.searchParams.get('ids')===B))
  for(const [ids,status] of [[[null],404],[[row(A)],503],[[row(B),row(B)],503]] as const){
    const x=rig()
    x.state.ids=[...ids]
    await x.get('/'+B,status)
  }
})
test('05 invalid inputs fail before any provider read',async()=>{
  const {get,state}=rig()
  for(const path of ['/bad','?cursor=unknown','?minTvl=-1','?fee=NaN','?window=1h','?sort=apr','?rewards=maybe','?mintA='+s])
    await get(path,400)
  assert.equal(state.calls.length,0)
})
test('06 malformed and spoofed candidates never pass by symbol',async()=>{
  const v=row(C)
  const bad=[{...v,type:'Standard'},{...v,programId:s},{...v,feeRate:0.25},
    {...v,mintB:{...v.mintB,address:D}},{...v,mintB:{...v.mintB,decimals:9}},
    {...v,config:{...v.config,tickSpacing:0}},{...v,config:{...v.config,id:'bad'}}]
  for(const candidate of bad) assert.deepEqual(addresses(await rig([[row(A),candidate]]).get(pair)),[A])
})
test('07 dynamic flag is not a surcharge and USD is not a rate',async()=>{
  const a=(await rig([[row(A)]]).get('?q=RAY%2FSOL')).items[0]
  assert.equal(a.address,A)
  assert.equal(a.feeRate,0.0025)
  assert.equal(a.feesUsd,20)
  assert.equal(a.volumeUsd,8000)
  assert.equal(a.feeTvl,20/125000)
  assert.equal(a.hasDynamicFee,true)
  assert.equal(a.dynamicFeeRate,null)
})
test('08 zero survives, unknown sorts last in both directions',async()=>{
  const {get}=rig([[row(A),{...row(B),day:{}},{...row(C),day:{volume:0,volumeFee:0}}]])
  for(const dir of ['asc','desc']){
    const out=await get(pair+'&sort=volume&direction='+dir)
    assert.deepEqual(addresses(out),dir==='asc'?[C,A,B]:[A,C,B])
    assert.equal(out.items[2].volumeUsd,null)
    assert.equal(out.items[2].feesUsd,null)
  }
})
test('09 incomplete scans never certify counts, empty or ranking',async()=>{
  const {get,state}=rig()
  state.failPage=2
  const out=await get(pair)
  assert.equal(out.coverage,'partial')
  assert.deepEqual(addresses(out),[A,C])
  assert.equal(out.items[0].tierCount,null)
  const other=rig()
  other.state.failPage=2
  const filtered=await other.get(pair+'&minTvl=180000')
  assert.deepEqual(filtered.items,[])
  assert.equal(filtered.coverage,'partial')
  assert.equal((await rig([[]]).get(pair)).coverage,'complete')
})
test('10 rate limit, cache boundaries and isolation',async()=>{
  const {get,state}=rig()
  const fresh=await get(pair)
  const n=state.calls.length
  state.throttle=1
  state.time=30999
  assert.equal((await get(pair)).stale,false)
  assert.equal(state.calls.length,n)
  state.time=31000
  const stale=await get(pair)
  assert.equal(stale.stale,true)
  assert.equal(stale.fetchedAt,fresh.fetchedAt)
  assert.equal(state.calls.length,n+1)
  await get(pair+'&minTvl=180000',503)
  assert.equal(state.calls.length,n+1)
  state.time=301000
  await get(pair,503)
  state.time=307000
  state.throttle=0
  assert.equal((await get(pair)).stale,false)
})
test('11 repeated page cannot inflate counts',async()=>{
  const out=await rig([[row(A)],[row(A)]]).get(pair)
  assert.equal(out.coverage,'partial')
  assert.deepEqual(addresses(out),[A])
  assert.equal(out.items[0].tierCount,null)
})
test('12 snapshot isolates changing data and binds the cursor',async()=>{
  const rows=Array.from({length:21},(_,i)=>row('1'.repeat(31)+'23456789ABCDEFGHJKLMN'[i],200000+i))
  const {get,state}=rig([rows])
  const out=await get('?window=24h')
  assert.deepEqual(addresses(out),rows.slice().reverse().slice(0,20).map(x=>x.id))
  assert.ok(typeof out.nextCursor==='string' && out.nextCursor.length)
  const suffix='&cursor='+encodeURIComponent(out.nextCursor)
  const n=state.calls.length
  state.pages=[[]]
  await get('?window=24h&minTvl=1'+suffix,400)
  const last=await get('?window=24h'+suffix)
  assert.deepEqual(addresses(last),[rows[0].id])
  assert.equal(last.nextCursor,null)
  assert.equal(state.calls.length,n)
  state.time=301000
  await get('?window=24h'+suffix,400)
})
test('13 list search accepts verified aliases, exact mints and exact IDs',async()=>{
  for(const q of ['sol/ray','RAY/SOL','ray',r]){
    const {get,state}=rig()
    const out=await get('?q='+encodeURIComponent(q))
    assert.deepEqual(addresses(out),[B,D,A,C])
    assert.equal(state.calls[0].pathname,'/pools/info/mint')
    assert.ok(['mint1','mint2'].some(k=>state.calls[0].searchParams.get(k)===r))
  }
  const {get,state}=rig()
  assert.deepEqual(addresses(await get('?q='+B)),[B])
  assert.equal(state.calls[0].pathname,'/pools/info/ids')
})
test('14 independent filters and metadata, refresh does not erase partial coverage',async()=>{
  const {get}=rig()
  const path=pair+'&fee=0.0005&fee=0.0025'
  const out=await get(path)
  assert.deepEqual(addresses(out),[B,D,A,C])
  assert.deepEqual(out.supportedWindows,['24h'])
  assert.deepEqual([...out.supportedSorts].sort(),['feeTvl','fees','tvl','volume'])
  assert.ok(out.supportedFilters.includes('fee'))
  assert.deepEqual(addresses(await get(pair+'&fee=0.0005')),[D,C])
  const x=rig()
  x.state.failPage=2
  const partial=await x.get(pair)
  x.state.time+=30000
  x.state.throttle=1
  const stale=await x.get(pair)
  assert.equal(stale.coverage,'partial')
  assert.equal(stale.stale,true)
  assert.equal(stale.fetchedAt,partial.fetchedAt)
})
test('15 bounded scans stop at the budget and sort ties by address',async()=>{
  const {get,state}=rig([A,B,C,D,s,usdc].map((_,i)=>[row('1'.repeat(31)+'765432'[i])]))
  const out=await get('?window=24h')
  assert.equal(state.calls.length,5)
  assert.equal(out.coverage,'partial')
  assert.deepEqual(addresses(out),'34567'.split('').map(ch=>'1'.repeat(31)+ch))
})
test('16 missing fields are distinct from an unsupported pool or service outage',async()=>{
  const x=rig()
  x.state.ids=[{...row(B),price:null,tvl:0,day:{volumeFee:10},farmOngoingCount:undefined}]
  const pool=(await x.get('/'+B+'?window=24h')).items[0]
  for(const field of ['price','volumeUsd','feeTvl','hasRewards']) assert.equal(pool[field],null)
  const y=rig()
  y.state.ids=[{...row(B),type:'Standard'}]
  await y.get('/'+B,404)
  const z=rig()
  z.state.failPage=1
  await z.get('/'+B,503)
})
test('17 no hidden results claim from a partial scan, remove only the floor',async()=>{
  const {get}=rig()
  const query=pair+'&fee=0.0005'
  const high=await get(query+'&minTvl=160000')
  assert.equal(high.coverage,'complete')
  assert.deepEqual(addresses(high),[])
  assert.deepEqual(addresses(await get(query)),[D,C])
  const x=rig()
  x.state.failPage=2
  assert.equal((await x.get(query+'&minTvl=160000')).coverage,'partial')
})
test('18 a new read succeeds after a failed read, query casing is safe',async()=>{
  const {get,state}=rig()
  state.failPage=1
  await get('?q=SOL%2FRAY',503)
  state.failPage=0
  const out=await get('?q=sol%2Fray')
  assert.deepEqual(addresses(out),[B,D,A,C])
  assert.equal(out.stale,false)
  assert.equal(out.items[0].asset.address,s)
  assert.equal(out.items[0].quote.address,r)
})
test('19 evidence for one address cannot prove a different detail',async()=>{
  const {get,state}=rig()
  assert.deepEqual(addresses(await get('/'+B+'?window=24h')),[B])
  state.ids=[null]
  await get('/'+D+'?window=24h',404)
  assert.equal(state.calls.at(-1)?.searchParams.get('ids'),D)
})
test('20 the previous complete result cannot make a new partial result complete',async()=>{
  const {get,state}=rig()
  const initial=await get(pair)
  assert.equal(initial.coverage,'complete')
  state.failPage=2
  state.time+=30000
  const next=await get(pair)
  assert.equal(next.coverage,'partial')
  assert.equal(next.items[0].tierCount,null)
  assert.deepEqual(addresses(next),[A,C])
})
test('21 rewards=false excludes unknown, missing price stays unknown',async()=>{
  const {get}=rig([[row(A),row(B),{...row(C),farmOngoingCount:null},{...row(D,115000),price:null}]])
  const out=await get(pair+'&rewards=false')
  assert.deepEqual(addresses(out),[A,D])
  assert.equal(out.items[1].price,null)
  assert.equal(out.items[0].tierCount,4)
})
test('22 same address with conflicting config is never presented as a choice',async()=>{
  const {get}=rig([[row(A),row(B)],[row(B,125000,500)]])
  const out=await get(pair)
  assert.deepEqual(addresses(out),[A])
  assert.equal(out.coverage,'partial')
  assert.equal(out.items[0].tierCount,null)
})
test('23 confirmed delisting overrides cached detail',async()=>{
  const {get,state}=rig()
  const path='/'+B+'?window=24h'
  assert.deepEqual(addresses(await get(path)),[B])
  state.time+=30000
  state.ids=[null]
  await get(path,404)
  state.failPage=1
  await get(path,503)
})
test('24 off-list queries cannot pollute numeric legacy reads',async()=>{
  const numeric={...row(D),mintB:{address:usdc,decimals:6,symbol:'USDC'}}
  const {get,state}=rig([[numeric]])
  const old=await get('')
  state.pages=[[{...row(B),day:null}]]
  const expanded=await get(pair)
  assert.deepEqual(addresses(expanded),[B])
  assert.equal(expanded.items[0].volumeUsd,null)
  assert.deepEqual(await get(''),old)
  assert.equal(old.items[0].volume24hUsd,8000)
})

test('25 only new upstream identities measure progress, even on filtered pages',async()=>{
  const rejected = {...row(C), mintB:{address:D,decimals:6,symbol:'RAY'}}
  const {get,state}=rig([[row(A)],[rejected],[row(B)]])
  const out=await get('?window=24h')
  assert.deepEqual(state.calls.map(u=>u.searchParams.get('page')),['1','2','3'])
  assert.deepEqual(addresses(out).sort(),[A,B].sort())
  assert.equal(out.coverage,'complete')
  assert.equal(out.items[0].tierCount,2)
})

test('26 interrupted page permits immediate caller retry without a fresh empty lockout',async()=>{
  const {get,state}=rig()
  const query=pair+'&minTvl=180000'
  state.failPage=2
  assert.equal((await get(query)).coverage,'partial')
  state.time+=1000
  state.failPage=0
  const next=await get(query)
  assert.equal(next.coverage,'complete')
  assert.deepEqual(addresses(next),[B])
  assert.equal(next.stale,false)
})

test('27 exact search miss clears older evidence in both detail modes only for that ID',async()=>{
  const {get,state}=rig()
  const legacy='/'+B, expanded=legacy+'?window=24h'
  await get(legacy)
  await get(expanded)
  state.ids=[row(D)]
  await get('/'+D)
  state.time+=30000
  state.ids=[null]
  const miss=await get('?q='+B)
  assert.deepEqual(miss.items,[])
  assert.equal(miss.coverage,'complete')
  state.failPage=1
  await get(legacy,503)
  await get(expanded,503)
  const other=await get('/'+D)
  assert.equal(other.stale,true)
  assert.deepEqual(addresses(other),[D])
})

test('28 Retry-After is honored across keys to the exact boundary',async()=>{
  const {get,state}=rig()
  state.throttle=1
  await get(pair,503)
  state.throttle=0
  const n=state.calls.length
  state.time+=4999
  await get('?window=24h',503)
  assert.equal(state.calls.length,n)
  state.time++
  assert.equal((await get('?window=24h')).coverage,'complete')
  assert.equal(state.calls.length,n+2)
})

test('29 filter normalization, WSOL aliases, repeated fees and invalid combinations',async()=>{
  const {get,state}=rig()
  for(const p of ['?q=RAY&mintA='+s+'&mintB='+r, '?mintA='+s+'&mintB='+s,
    '?q=RAY%2F', '?direction=up', '?fee=2', '?q=SOL&q=RAY','?minTvl=1&minTvl=2','?x=1'])
    await get(p,400)
  assert.equal(state.calls.length,0)
  const first=await get('?q=WSOL%2Fray&fee=0.0005&fee=0.0025')
  const again=await get('?q=RAY%2FSOL&sort=tvl&direction=desc&window=24h&fee=0.00250&fee=0.00050&fee=0.0005')
  assert.deepEqual(addresses(first),[B,D,A,C])
  assert.deepEqual(again,first)
  assert.equal(state.calls.length,2)
  assert.deepEqual([...first.supportedFilters].sort(),['fee','minTvl','rewards'])
})

test('30 an unknown TVL is not evidence of a low TVL and can survive All sizes',async()=>{
  const {get}=rig([[row(C,40000,500),{...row(D,10000,500),tvl:null},row(A)]])
  const q=pair+'&fee=0.0005'
  assert.deepEqual(addresses(await get(q+'&minTvl=100000')),[])
  const out=await get(q)
  assert.deepEqual(addresses(out),[C,D])
  assert.equal(out.items[1].liquidityUsd,null)
  assert.equal(out.items[1].feeTvl,null)
  assert.equal(out.items.filter((p:any)=>p.liquidityUsd!==null&&p.liquidityUsd<100000).length,1)
})

test('31 21 same-fee pools, another pair, mixed orientation and a newer generation',async()=>{
  const rows=Array.from('23456789ABCDEFGHJKLMN',(ch,i)=>row('1'.repeat(31)+ch,140000+i))
  const reversed={...rows[0],mintA:rows[0].mintB,mintB:rows[0].mintA,price:0.25}
  const other={...row(D,100000),mintB:{address:usdc,decimals:6,symbol:'USDC'}}
  const {get,state}=rig([[reversed,...rows.slice(1,12)],[...rows.slice(12),other]])
  const q='?window=24h'
  const first=await get(q)
  assert.equal(first.items.length,20)
  assert.ok(first.items.every((p:any)=>p.tierCount===21))
  const suffix='&cursor='+encodeURIComponent(first.nextCursor)
  state.pages=[[row(A)]]
  state.time+=30000
  assert.deepEqual(addresses(await get(q)),[A])
  const n=state.calls.length
  const second=await get(q+suffix)
  assert.deepEqual(addresses(second),[reversed.id,D])
  assert.deepEqual(second.items.map((p:any)=>p.tierCount),[21,1])
  assert.equal(second.items[0].asset.address,r)
  assert.equal(second.items[0].price,0.25)
  assert.equal(second.stale,true)
  assert.equal(second.fetchedAt,first.fetchedAt)
  assert.equal(state.calls.length,n)
})

test('32 malformed or untrusted targets are distinct from successful reads',async()=>{
  const x=rig()
  await x.get('?mintA='+s+'&mintB='+C,404)
  x.state.ids=[{...row(B),config:{...row(B).config,id:'bad'}}]
  await x.get('/'+B+'?window=24h',503)
  x.state.ids=[{...row(B),day:null}]
  await x.get('/'+B,503)
  const expanded=await x.get('/'+B+'?window=24h')
  assert.equal(expanded.items[0].volume24hUsd,null)
})

test('33 shared scan deadline discards late evidence and allows a new read',async()=>{
  let clock=1000, slow=true
  const api=createEarnRoutes(async input=>{
    const u=new URL(input instanceof Request?input.url:String(input))
    const first=u.searchParams.get('page')==='1'
    if(slow) clock+=first?7500:600
    return Response.json({success:true,data:{data:[row(first?A:B)],hasNextPage:first}})
  },()=>clock)
  const partial=await (await api.request(base+pair)).json() as any
  assert.equal(partial.coverage,'partial')
  assert.deepEqual(addresses(partial),[A])
  slow=false
  const recovered=await (await api.request(base+pair)).json() as any
  assert.equal(recovered.coverage,'complete')
  assert.deepEqual(addresses(recovered).sort(),[A,B].sort())
})

test('34 missing Retry-After uses the full fallback interval',async()=>{
  let clock=1000,calls=0
  const api=createEarnRoutes(async()=>{
    calls++
    return calls===1?new Response(null,{status:429}):Response.json({success:true,data:{data:[row(A)],hasNextPage:false}})
  },()=>clock)
  assert.equal((await api.request(base+pair)).status,503)
  clock+=29999
  assert.equal((await api.request(base+'?q=RAY')).status,503)
  assert.equal(calls,1)
  clock++
  assert.equal((await api.request(base+'?q=RAY')).status,200)
  assert.equal(calls,2)
})

test('35 fee income sort uses the whole scan and the floor is inclusive',async()=>{
  const {get}=rig([[row(A,100000),row(C,99999,500)],[{...row(B,100000),day:{volume:500,volumeFee:50}}]])
  const q=pair+'&minTvl=100000&sort=fees'
  const out=await get(q)
  assert.deepEqual(addresses(out),[B,A])
  assert.equal(out.items[0].tierCount,2)
  assert.deepEqual(addresses(await get(q+'&direction=asc')),[A,B])
})
