import assert from 'node:assert/strict'
import test from 'node:test'
import {createWalletSummaryRoutes} from './routes.js'
import {heliusKey} from './source-history.js'
import {quantities} from './value-history.js'
import type {WalletValuePage} from '@myboon/shared/wallet-summary'
import type {PhoenixUpstream} from '../phoenix/index.js'

const wallet='1'.repeat(32),from='2025-01-01T00:00:00Z',to='2025-01-01T03:00:00Z'
const start=Date.parse(from)
const route=(source:string,end=to)=>'/value-history?source='+source+'&'+(source==='polymarket'?'evm=0x'+'a'.repeat(40):'solana='+wallet)+'&interval=1h&from='+from+'&to='+end
const historyPhoenix={
  getRawSdkClient:()=>({pda:{getTraderAddress:()=> 'trader'}}),
  fetchJson:async(path:string)=>{
    assert.match(path,/traders\/trader\/portfolio-values/)
    return [{startTime:start/1000,endTime:start/1000+3599,value:0},
      {startTime:start/1000+3600,endTime:start/1000+4500,value:11},
      {startTime:start/1000+7200,endTime:start/1000+10799,value:14,traderPubkey:'wrong'}]
  }
} as unknown as PhoenixUpstream
const app=createWalletSummaryRoutes({service:{} as never,historyPhoenix})
const read=async(url:string)=>await (await app.request(url)).json() as WalletValuePage

test('Pacifica retains only latest in-bucket equity, preserving zero and holes',async()=>{
  const original=globalThis.fetch
  try {
    globalThis.fetch=async()=>Response.json({success:true,data:[1,51000,7200100,10800000].map((ms,i)=>({
      timestamp:start+ms,account_equity:String([25,0,17,888][i]),pnl:'5'}))})
    const result=await read(route('pacifica'))
    assert.deepEqual(result.points.map(p=>p.valueUsd),['0','17'])
    assert.equal(result.points[0].observedAt,'2025-01-01T00:00:51.000Z')
    assert.equal(result.coverage,'partial')
  }finally{globalThis.fetch=original}
})
test('Phoenix rejects unfinished and mismatched trader samples',async()=>{
  const result=await read(route('phoenix'))
  assert.deepEqual(result.points.map(p=>[p.at,p.valueUsd]),[['2025-01-01T01:00:00.000Z','0']])
})
test('unsupported sources, cursor isolation, page boundaries and malformed windows',async()=>{
  for(const source of ['spot','meteora','polymarket'])assert.equal((await read(route(source))).coverage,'unavailable')
  const url=route('meteora','2025-02-02T00:00:00Z')
  const page=await read(url)
  assert.ok(page.nextCursor)
  const next=url+'&cursor='+page.nextCursor
  assert.equal((await read(next)).from,page.to)
  assert.equal((await app.request(next.replace(wallet,'2'.repeat(32)))).status,400)
  assert.equal((await app.request(route('spot',from))).status,400)
})
test('direct evidence survives failed replay and trusted RPC configuration is isolated',()=>{
  assert.equal(quantities(10n,8n,[-1n]),null)
  assert.equal(quantities(10n,10n,[null]),null)
  assert.deepEqual(quantities(10n,0n,[2n,-12n]),[12n,0n])
  assert.equal(heliusKey({heliusRpcUrl:'https://mainnet.helius-rpc.com.example.org/?api-key=wrong'}),null)
  assert.equal(heliusKey({heliusRpcUrl:'https://mainnet.helius-rpc.com/?api-key=server'}),'server')
})
