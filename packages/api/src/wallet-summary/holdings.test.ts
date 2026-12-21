import test from 'node:test'
import assert from 'node:assert/strict'
import {SOL_MINT} from '@myboon/shared/latest-updates'
import {joinHoldings} from './holdings.js'
import {createWalletSummaryRoutes} from './routes.js'

const solana='1'.repeat(32)
const token={mint:SOL_MINT,symbol:'SOL',icon:null,name:null,amount:'100',decimals:9,uiAmount:1e-7,priceUsd:1,valueUsd:0}
const wallet={wallet:solana,totalValueUsd:0,tokens:[token,{...token}]}
test('native SOL and wrapped balances never merge or count a market mirror',()=>{
  const quote={row:{network:'solana',token_type:'native',decimals:9,balance_raw:'100',h24_price_change_percentage:'-4'},at:1,stale:false}
  const joined=joinHoldings(wallet,[quote],10,[],t=>t===token?'native':'spl')
  assert.deepEqual(joined.items.map(i=>[i.kind,i.move24hPct,i.quantityRaw]),[['native','-4','100'],['spl',null,'100']])
  assert.equal(joined.partial,true)
  assert.equal(joinHoldings(wallet,[quote,quote],10,[],()=> 'native').items.length,1)
  assert.equal(joinHoldings(wallet,[quote],1e6,[],()=> 'native').items[0]?.freshness,'stale')
})
test('bad addresses avoid reads, unavailable holdings retry without reusing a different account',async()=>{
  let calls=0
  const app=createWalletSummaryRoutes({service:{getSummary:async()=>{throw Error()}},holdings:async()=>{
    if(++calls===1)throw Error()
    return joinHoldings(wallet,[],0,[],()=> 'native')
  }})
  assert.equal((await app.request('/holdings?solana=no')).status,400)
  assert.equal(calls,0)
  assert.equal((await app.request('/holdings?solana='+solana)).status,503)
  assert.equal((await app.request('/holdings?solana='+solana)).status,200)
  assert.equal((await app.request('/trading-result?solana='+solana+'&assetKey=solana:spl:'+solana)).status,404)
})
test('preserves exact Helius raw balances without changing existing Spot response fields',async()=>{
  const {createSpotBalances}=await import('../spot/balances.js')
  const original=globalThis.fetch
  try{
    globalThis.fetch=async()=>new Response('{"result":{"items":[{"interface":"FungibleToken","id":"'+solana+'","token_info":{"balance":100000000000000007,"decimals":9}}]}}')
    const data=await createSpotBalances({heliusRpcUrl:'https://example.test'}).fetchWalletBalances(solana)
    assert.equal(joinHoldings(data,[],0).items[0]?.quantityRaw,'100000000000000007')
    assert.equal(Object.hasOwn(data.tokens[0],'kind'),false)
  }finally{globalThis.fetch=original}
})
test('a full Helius page remains partial when non-fungibles are filtered out',async()=>{
  const {createSpotBalances}=await import('../spot/balances.js')
  const original=globalThis.fetch
  try {
    globalThis.fetch=async()=>new Response(JSON.stringify({result:{items:Array(1000).fill({interface:'V1_NFT'})}}))
    const data=await createSpotBalances({heliusRpcUrl:'https://example.test'}).fetchWalletBalances(solana)
    assert.deepEqual(data.tokens,[])
    assert.deepEqual(joinHoldings(data,[],0).gaps,['Spot page limit reached'])
  } finally {globalThis.fetch=original}
})
