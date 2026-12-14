import test from 'node:test'
import assert from 'node:assert/strict'
import { SOL_MINT as mint, SOL_POOL as pool } from '@myboon/shared/latest-updates'
import { USDC_MINT as quote, iso } from './market-reads.js'
import type { CoingeckoClient } from './client.js'
import { discoveryRoutes } from './discovery-routes.js'
import { createCoinHeatmap } from '../market-heatmap/coingecko.js'
import { coinWalletActivity } from '../wallet-activity/coingecko.js'
import { indicator } from './indicators.js'
const now=Date.UTC(2026,11,10)
function fixture(response:(path:string)=>unknown) {
  const calls:string[]=[]
  const client:CoingeckoClient={async get<T>(path:string){
    calls.push(path)
    const data=response(path)
    return data===undefined?{ok:false,reason:'upstream_error'}:{ok:true,data:data as T,fetchedAt:now,stale:false}
  }}
  return {calls,client}
}
const ref=(id:string)=>({data:{id}})
const p={id:'solana_'+pool,attributes:{address:pool,name:'SOL/USDC',volume_usd:{h24:'20',m5:'10'}},
  relationships:{base_token:ref('solana_'+mint),quote_token:ref('solana_'+quote),dex:ref('pumpswap')}}
function searchPool(i:number,rank:unknown) {
  const address='0x'+(i+1).toString(16).padStart(40,'0')
  return {id:'eth_'+address,type:'pool',attributes:{address,name:'WETH / USDC',trending_rank:rank,
    reserve_in_usd:'25000',volume_usd:{h24:'125.5'}},relationships:{network:ref('eth'),dex:ref('uniswap_v3'),
    base_token:ref('eth_0x'+'a'.repeat(40)),quote_token:ref('eth_0x'+'b'.repeat(40))}}
}
test('attention and search expose all ten provider ranks as one-based ranks',async()=>{
  const data=Array.from({length:10},(_,i)=>searchPool(i,i))
  const {client}=fixture(path=>path==='/onchain/pools/trending_search'?{data}:undefined)
  const routes=discoveryRoutes(client)
  for(const path of ['/market/activity/attention','/market/discovery?kind=search']){
    const response=await routes.request(path)
    assert.equal(response.status,200)
    const page=await response.json()
    assert.equal(page.scope,'cross-network')
    assert.equal(page.nextCursor,null)
    assert.equal(page.items.length,10)
    for(const [i,row] of data.entries()){
      assert.equal(page.items[i].poolId,'eth:'+row.attributes.address)
      assert.equal(page.items[i].rank,i+1)
      assert.equal(page.items[i].rankAt,iso(now))
      assert.equal(page.items[i].volumeUsd,125.5)
    }
  }
})
test('search preserves gaps and keeps pools with absent or invalid ranks unranked',async()=>{
  const data=[0,undefined,null,-1,1.5,'2',Number.MAX_SAFE_INTEGER,9].map((rank,i)=>searchPool(i,rank))
  const {client}=fixture(()=>({data:[data[0],...data]}))
  const page=await (await discoveryRoutes(client).request('/market/activity/attention')).json()
  assert.equal(page.items.length,data.length)
  assert.equal(page.items[0].rank,1)
  for(const item of page.items.slice(1,-1)){
    assert.equal(item.rank,undefined)
    assert.equal(item.rankAt,undefined)
  }
  assert.equal(page.items.at(-1).rank,10)
})
test('unranked pool pages ignore provider search ranks',async()=>{
  const {client}=fixture(()=>({data:[{...p,attributes:{...p.attributes,trending_rank:0}}]}))
  const routes=discoveryRoutes(client)
  for(const path of ['/market/discovery?kind=new','/market/discovery?kind=trending','/market/activity/sectors?categoryId=dex']){
    const page=await (await routes.request(path)).json()
    assert.equal(page.items[0].rank,undefined)
    assert.equal(page.items[0].rankAt,undefined)
  }
})
test('heatmap reads tokens once, deduplicates pool TV and uses matching periods',async()=>{
  const {client,calls}=fixture(path=>path.includes('trending_pools')?{data:[p,p]}:{data:[{attributes:{
    address:mint,name:'Solana',symbol:'SOL',price_usd:'2',price_change_percentage:{h24:'-1'},volume_usd:{h24:'85'},
  }}]})
  const service=createCoinHeatmap(client)
  const daily=await service.getHeatmap('24h')
  assert.equal(calls.length,2)
  assert.equal(daily.tokens.length,1)
  assert.equal(daily.tokens[0].volumeUsd,85)
  assert.equal(daily.tokens[0].priceChangePct,-1)
  const five=await service.getHeatmap('5m')
  assert.equal(five.tokens[0].volumeUsd,10)
  assert.equal(five.tokens[0].priceChangePct,null)
  assert.equal(five.partial,true)
  assert.equal((await service.getHeatmap('1h')).tokens.length,0)
})
test('unsupported liquidity skips provider, supported empty page differs from missing',async()=>{
  const {client,calls}=fixture(path=>path.includes('liquidity_events')?{data:[],meta:{next_cursor:null}}:{data:[p,p]})
  const routes=discoveryRoutes(client)
  const url='/market/discovery/solana/'+pool+'/liquidity'
  assert.equal((await (await routes.request(url)).json()).coverage,'unsupported')
  assert.equal((await routes.request('/market/discovery?kind=search&cursor=2')).status,400)
  assert.equal(calls.length,0)
  const data=await (await routes.request('/market/discovery?kind=new')).json()
  assert.equal(data.items.length,1)
  assert.equal(data.items[0].base,mint)
  assert.equal((await (await routes.request(url)).json()).coverage,'page')
  const sectors=await (await routes.request('/market/activity/sectors?categoryId=dex')).json()
  assert.equal(sectors.network,'solana')
  assert.equal(sectors.constituents.length,1)
  assert.equal(sectors.uniqueVolumeUsd,undefined)
})
test('missing wallet labels, repeated cursor, overlaps and a separate failed transfer stream',async()=>{
  const wallet='B'.repeat(44)
  const trade={id:'event',attributes:{tx_from_address:wallet,tx_hash:'C'.repeat(88),block_timestamp:iso(now-500),
    from_token_address:quote,to_token_address:mint,to_token_amount:'4',volume_in_usd:'3'}}
  const {client,calls}=fixture(path=>path.includes('top_holders')?{data:{attributes:{holders:[{address:wallet}]}}}:
    path.includes('top_traders')?{data:{attributes:{traders:[{address:wallet}]}}}:
    path.includes('/trades')?{data:[trade,{...trade,id:'event2'}],meta:{next_cursor:'next'}}:undefined)
  const data=await coinWalletActivity(client,async()=>({tokens:[{address:mint,name:'Solana',symbol:'SOL'}],
    fetchedAt:iso(now),stale:false}),()=>now).getActivity()
  assert.equal(data.status,'partial')
  assert.equal(data.coverage.walletCount,1)
  assert.equal(data.provenance?.length,2)
  assert.equal(data.activities.length,2)
  assert.equal(data.activities[0].action,'buy')
  assert.deepEqual(data.activities[0].walletLabels,[])
  assert.equal(data.streams?.transfers,'unavailable')
  assert.equal(calls.length,5)
})
test('gated indicators reject live reads until enabled. Revisions replace earlier flows',async()=>{
  const {client,calls}=fixture(()=>undefined)
  const routes=discoveryRoutes(client)
  const response=await routes.request('/market/indicators/sentiment')
  assert.equal(response.status,503)
  assert.equal((await response.json()).retryable,false)
  assert.equal(calls.length,0)
  const base={asOf:iso(now),updatedAt:iso(now),provider:'test',scope:'US',attribution:'example'}
  const flow={assetId:'bitcoin',currency:'USD',tradingDate:'2026-12-09',netFlow:0,revision:1,status:'preliminary'}
  const read=async()=>({...base,items:[{...flow,revision:2,status:'final',netFlow:-10},flow]})
  const body=await indicator('us-etf-flows',{read,maxAgeMs:1},now)
  assert.equal(body.items.length,1)
  assert.equal((body.items[0] as {netFlow:number}).netFlow,-10)
  const value={observedAt:iso(now),scale:'0–100',value:44}
  const result=await indicator('sentiment',{read:async()=>({...base,items:[value]}),maxAgeMs:1},now)
  assert.deepEqual(result.items,[value])
})
