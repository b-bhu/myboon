import assert from 'node:assert/strict'
import test from 'node:test'
import { SOL_POOL, SOL_MINT } from '@myboon/shared/latest-updates'
import type { CoingeckoClient } from '../coingecko/client.js'
import { USDC_MINT } from '../coingecko/market-reads.js'
import { discoveryRoutes } from '../coingecko/discovery-routes.js'
import { usd } from './discovery.js'
import { attention, sectors } from './markets.js'
import { sentiment, sentimentSource } from './sentiment.js'

const day = 86_400_000
const close = Math.floor(Date.now()/day)*day
const now = Date.now()
function fixture(read: (path: string) => unknown) {
  const client: CoingeckoClient = { async get<T>(path:string) {
    return { ok:true, stale:false, fetchedAt:now, data:read(path) as T }
  }}
  return client
}
const relation = (id:string)=>({data:{id}})
function pool(id:string, volume:number) {
  return {id:'solana_'+id, attributes:{address:id, name:'SOL / USDC',trending_rank:7,
    volume_usd:{h24:String(volume)},reserve_in_usd:'9800'},
    relationships:{network:relation('solana'),dex:relation('orca'),base_token:relation('solana_'+SOL_MINT),
      quote_token:relation('solana_'+USDC_MINT)}}
}
test('cross-network search preserves provider rank and omits unverified identities', async()=>{
  const sol = pool(SOL_POOL,10000)
  const client = fixture(()=>({data:[{...sol,id:'eth_'+SOL_POOL},sol,sol]}))
  const events = await attention(client, now)
  assert.equal(events.length,1)
  assert.equal(events[0].metric.value,8)
  assert.match(events[0].coverage,/across all networks/)
  assert.equal(events[0].mint,SOL_MINT)
})
test('sector sample excludes global pools, deduplicates within and across categories',async()=>{
  const sol = pool(SOL_POOL,10000)
  const second = pool('2'.repeat(40),5000)
  const foreign = {...second, id:'eth_'+second.attributes.address}
  const client = fixture(path=>({data:path.includes('/defi/')?[sol,second,sol,foreign]:[sol,foreign]}))
  const [item] = await sectors(client,now)
  assert.deepEqual(item.sectors?.map(s => s.categoryId), ['defi','meme','ai'])
  assert.equal(item.sectors?.[0].volumeUsd,15000)
  assert.equal(item.facts.length,2)
  assert.ok(item.summary.includes(usd.format(15000)))
  assert.equal(item.facts[0].mint,SOL_MINT)
  assert.deepEqual(await sectors(fixture(()=>({data:[foreign]})),now),[])
})
test('the completed daily index produces a dated event only with a comparable predecessor', async()=>{
  const rows = [[close-day,9,'extreme_fear'],[close-2*day,17,'extreme_fear']]
  const client = fixture(()=>({fear_and_greed:rows}))
  const routes = discoveryRoutes(client,{sentiment:sentimentSource(client)})
  const result = await routes.request('/market/indicators/sentiment')
  assert.equal(result.status,200)
  const body = await result.json()
  assert.equal(body.items[0].classification,'Extreme fear')
  assert.equal(body.items[0].priorChange,-8)
  const [item] = await sentiment(client,now)
  assert.equal(item.metric.value,9)
  assert.equal(Date.parse(item.observedAt),close)
  assert.match(item.headline,/falls 8/)
  rows.pop()
  assert.deepEqual(await sentiment(client,now),[])
  const disabled = await routes.request('/market/indicators/us-etf-flows')
  assert.equal(disabled.status,503)
  assert.equal((await disabled.json()).retryable,false)
  rows.push(rows[0])
  assert.equal((await routes.request('/market/indicators/sentiment')).status,503)
})
test('first network response may complete after a request starts',async()=>{
  const date = Date.now
  let tick = now
  try {
    Date.now = () => tick
    const delayed: CoingeckoClient = { async get<T>() {
      tick += 330
      return { ok:true, stale:false, fetchedAt:tick, data:{fear_and_greed:[[close-day,65,'greed']]} as T }
    }}
    const result = await discoveryRoutes(delayed,{sentiment:sentimentSource(delayed)}).request('/market/indicators/sentiment')
    assert.equal(result.status,200)
  } finally { Date.now = date }
})
