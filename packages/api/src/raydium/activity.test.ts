import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { getBase58Decoder, getBase58Encoder } from '@solana/kit'
import { createEarnRoutes } from '../earn/routes.js'

// Synthetic mainnet-shaped accounts. Never submit. Numbers chosen for exact assertions.
const b58 = (bytes: Buffer) => getBase58Decoder().decode(bytes)
const raw = (s: string) => Buffer.from(getBase58Encoder().encode(s))
const key = (i: number) => b58(Buffer.alloc(32,i))
const sig = (i: number) => b58(Buffer.alloc(64,i))
const pool=key(1), config=key(2), payer=key(3), router=key(4)
const sol='So11111111111111111111111111111111111111112'
const usdc='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const clmm='CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK'
const token='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const t22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
const row={ id:pool, type:'Concentrated', programId:clmm, config:{id:config,tradeFeeRate:2500,tickSpacing:60},
  feeRate:0.0025,mintA:{address:sol,decimals:9},mintB:{address:usdc,decimals:6} }
const rpc='https://fixture.invalid/rpc'
const now=1750000000123
function u(n: bigint|number, size=8) {
  return Buffer.from(BigInt(n).toString(16).padStart(size*2,'0'),'hex').reverse()
}
const tag=(s:string)=>createHash('sha256').update(s).digest().subarray(0,8)
const ix=(s:string,...parts:Buffer[])=>b58(Buffer.concat([tag('global:'+s),...parts]))
const event=(s:string,...parts:Buffer[])=>'Program data: '+Buffer.concat([tag('event:'+s),...parts]).toString('base64')
const start=(p:string,h:number)=>'Program '+p+' invoke ['+h+']'
const end=(p:string)=>'Program '+p+' success'
const send=(from:number,mint:number,to:number,authority:number,n:bigint|number,d:number,h:number)=>({
  programIdIndex:12,accounts:[from,mint,to,authority],data:b58(Buffer.concat([u(12,1),u(n),u(d,1)])),stackHeight:h
})
const transfers=(h:number)=>Array.from({length:2},()=>[start(token,h),end(token)]).flat()
const paid=9007199254740993n
// v0 router swap with two inner token transfers, then a direct increase using the same token accounts.
function mixed(i=1,slot=88) {
  const keys=[payer,key(5),key(6),key(7),key(8),key(9),key(10),key(11),key(12),key(13),key(14),
    clmm,token,t22,memo,router,config,sol,usdc] // loaded writable pool = 19
  const swap={programIdIndex:11,accounts:[0,16,19,1,2,3,4,5,12,13,14,17,18,6],
    data:ix('swap_v2',u(paid),u(1),u(0,16),u(1,1)),stackHeight:2}
  const add={programIdIndex:11,accounts:[0,7,19,8,9,6,10,1,2,3,4,12,13,17,18],
    data:ix('increase_liquidity_v2',u(77,16),u(500),u(800),u(0,2)),stackHeight:1}
  const swapLog=event('SwapEvent',raw(pool),raw(payer),raw(keys[1]),raw(keys[2]),
    u(paid),u(0),u(1500000),u(0),u(1,1),u(1n<<64n,16),u(1000,16),u(0,4),u(25),u(0))
  const calc=event('LiquidityCalculateEvent',u(1000,16),u(1n<<64n,16),u(0,4),u(5),u(8),u(0),u(0),u(0),u(0))
  const inc=event('IncreaseLiquidityEvent',raw(key(25)),u(77,16),u(5),u(8),u(0),u(0))
  return {slot,blockTime:1750000000,version:0,
    transaction:{signatures:[sig(i)],message:{accountKeys:keys,
      header:{numRequiredSignatures:1,numReadonlySignedAccounts:0,numReadonlyUnsignedAccounts:8},
      recentBlockhash:key(26),addressTableLookups:[{accountKey:key(27),writableIndexes:[2],readonlyIndexes:[]}],
      instructions:[{programIdIndex:15,accounts:[...swap.accounts,11],data:'2',stackHeight:1},add]}},
    meta:{err:null,loadedAddresses:{writable:[pool],readonly:[]},
      innerInstructions:[
        {index:0,instructions:[swap,send(1,17,3,0,paid,9,3),send(4,18,2,19,1500000,6,3)]},
        {index:1,instructions:[send(1,17,3,0,5,9,2),send(2,18,4,0,8,6,2)]}],
      logMessages:[start(router,1),start(clmm,2),swapLog,...transfers(3),end(clmm),end(router),
        start(clmm,1),calc,...transfers(2),inc,end(clmm)]}}
}
function removed(onlyFees=false) {
  const src=mixed()
  const liq=onlyFees?0:9, amount=onlyFees?0:11
  const decrease={programIdIndex:11,accounts:[0,7,9,19,8,3,4,6,10,1,2,12,13,14,17,18],
    data:ix('decrease_liquidity_v2',u(liq,16),u(0),u(0)),stackHeight:1}
  const log=event('DecreaseLiquidityEvent',raw(key(25)),u(liq,16),u(amount),u(0),u(3),u(2),
    u(0),u(0),u(0),u(0),u(0))
  return {slot:88,blockTime:null,version:'legacy',
    transaction:{signatures:[sig(1)],message:{accountKeys:[...src.transaction.message.accountKeys,pool],
      header:{numRequiredSignatures:1,numReadonlySignedAccounts:0,numReadonlyUnsignedAccounts:0},
      recentBlockhash:key(26),instructions:[decrease]}},
    meta:{err:null,innerInstructions:[{index:0,instructions:[send(3,17,1,19,amount+3,9,2),send(4,18,2,19,2,6,2)]}],
      logMessages:[start(clmm,1),...transfers(2),log,end(clmm)]}}
}
const listed=(i:number,slot=88)=>({signature:sig(i),slot,err:null,confirmationStatus:'confirmed',blockTime:null,memo:null})
function rig() {
  const s={at:now,ids:[row] as unknown[],calls:[] as URL[],rpc:[] as {method:string,params:unknown[]}[],
    list:[listed(1)] as unknown[],down:false,tx:async (_signature:string):Promise<unknown>=>mixed()}
  const api=createEarnRoutes(async(input,init)=>{
    const url=new URL(input instanceof Request?input.url:String(input))
    s.calls.push(url)
    if(url.href!==rpc) return Response.json({success:true,data:s.ids})
    const req=JSON.parse(String(init?.body))
    s.rpc.push(req)
    if(s.down) return new Response(null,{status:503})
    const result=req.method==='getSignaturesForAddress'?s.list:await s.tx(req.params[0])
    return Response.json({jsonrpc:'2.0',id:req.id,result})
  },()=>s.at,{activity:{solanaRpcUrl:rpc}})
  async function get(query='?kind=swaps',status=200,id=pool) {
    const r=await api.request('/raydium/pools/'+id+'/activity'+query)
    assert.equal(r.status,status,query)
    const out=await r.json() as any
    if(status!==200) assert.deepEqual(out,{error:status===400?'invalid_request':status===404?'not_found':'unavailable'})
    return out
  }
  return {s,get}
}
const liquidity='?kind=liquidity'
const leg=(mint:string,amountRaw:string,direction:string)=>({mint,decimals:mint===sol?9:6,amountRaw,direction})

test('R12 fixture sanity (offline, no handler)',()=>{
  const tx=mixed()
  const [swap,transfer]=tx.meta.innerInstructions[0].instructions
  assert.equal(raw(swap.data).length,41)
  assert.equal(raw(transfer.data).readBigUInt64LE(1),paid)
  const logs=tx.meta.logMessages.filter(x=>x.startsWith('Program data: '))
  assert.deepEqual(logs.map(x=>Buffer.from(x.slice(14),'base64').length),[221,92,88])
  assert.equal(Buffer.from(removed().meta.logMessages.at(-2)!.slice(14),'base64').length,128)
})
test('R12 request validation runs before provider I/O',async()=>{
  const {get,s}=rig()
  for(const q of ['', '?kind=', '?kind=Swap', '?kind=swaps&kind=swaps','?kind=swaps&extra=x',
      '?kind=swaps&cursor=', '?kind=swaps&cursor=bad','?kind=swaps&cursor=a&cursor=b']) await get(q,400)
  await get(liquidity,400,'bad')
  assert.equal(s.calls.length,0)
})
test('R12 exact lookup, miss versus corruption',async()=>{
  for(const [ids,status] of [[[null],404],[[{...row,id:key(34)}],503]] as const){
    const {get,s}=rig()
    s.ids=[...ids]
    await get(liquidity,status)
    assert.equal(s.rpc.length,0)
    assert.equal(s.calls[0].pathname,'/pools/info/ids')
    assert.equal(s.calls[0].searchParams.get('ids'),pool)
  }
})
test('R12 one signature in both feeds, exact integer legs, no inferred owner',async()=>{
  const {get,s}=rig()
  const out=await get()
  assert.deepEqual(s.rpc.map(q=>[q.method,q.params]),[
    ['getSignaturesForAddress',[pool,{commitment:'confirmed',limit:20}]],
    ['getTransaction',[sig(1),{commitment:'confirmed',encoding:'json',maxSupportedTransactionVersion:0}]]
  ])
  for(const [page,path,eventIndex,action,amounts] of [
    [out,'0.0',0,'swap',[leg(sol,'9007199254740993','paid'),leg(usdc,'1500000','received')]],
    [await get(liquidity),'1',1,'deposit',[leg(sol,'5','paid'),leg(usdc,'8','paid')]]
  ] as const){
    assert.equal(page.items.length,1)
    const {actor, ...item}=page.items[0]
    if(actor!==undefined) assert.equal(actor,payer)
    assert.deepEqual({...page,items:[item]},{coverage:'complete',asOf:now,nextCursor:null,
      items:[{signature:sig(1),path,eventIndex,slot:88,time:1750000000000,action,amounts}]})
  }
})
test('R12 direct legacy withdrawal excludes fees, zero principal is quiet',async()=>{
  for(const fees of [true,false]){
    const {get,s}=rig()
    s.tx=async()=>removed(fees)
    const page=await get(liquidity)
    assert.equal(page.coverage,'complete')
    assert.equal(page.items.length,fees?0:1)
    if(!fees){
      const item=page.items[0]
      assert.equal(item.action,'withdrawal')
      assert.equal(item.time,null)
      assert.deepEqual(item.amounts,[leg(sol,'11','received')])
    }
  }
})
test('R12 duplicate, failed signature and gap retain just verified events',async()=>{
  const {get,s}=rig()
  s.list=[listed(1),listed(1),{...listed(2),err:{InstructionError:[0,'InvalidArgument']}},listed(3)]
  s.tx=async id=>id===sig(1)?mixed():null
  const page=await get()
  assert.equal(page.coverage,'partial')
  assert.deepEqual(page.items.map((x:any)=>x.signature),[sig(1)])
  assert.deepEqual(s.rpc.slice(1).map(x=>x.params[0]).sort(),[sig(1),sig(3)].sort())
})
test('R12 retry after source failure and exact freshness boundary',async()=>{
  const {get,s}=rig()
  s.down=true
  await get(liquidity,503)
  s.down=false
  s.list=[]
  const empty={items:[],nextCursor:null,coverage:'complete',asOf:now}
  assert.deepEqual(await get(liquidity),empty)
  s.list=[listed(1)]
  s.at+=14999
  assert.deepEqual(await get(liquidity),empty)
  s.at++
  assert.equal((await get(liquidity)).items.length,1)
})
test('R12 simultaneous reads coalesce, responses arriving backwards keep same-slot order',async()=>{
  const {get,s}=rig()
  s.list=[listed(1),listed(2),listed(3,87)]
  let release!:()=>void
  const hold=new Promise<void>(r=>{release=r})
  s.tx=async id=>{
    if(id===sig(1)) { await hold; return mixed() }
    release()
    return id===sig(2)?mixed(2):mixed(3,87)
  }
  const [a,b]=await Promise.all([get(),get()])
  assert.deepEqual(a,b)
  assert.deepEqual(a.items.map((x:any)=>x.signature),[sig(1),sig(2),sig(3)])
  assert.equal(s.rpc.length,4)
})
test('R12 resume after a full nonmatching interval, isolate cursors, expire on boundary',async()=>{
  const {get,s}=rig()
  s.list=Array.from({length:20},(_,i)=>({...listed(i+1),err:{InstructionError:[0,'InvalidArgument']}}))
  const first=await get()
  assert.deepEqual(first.items,[])
  assert.ok(typeof first.nextCursor==='string'&&first.nextCursor.length>0)
  const c='&cursor='+encodeURIComponent(first.nextCursor)
  await get(liquidity+c,400)
  await get('?kind=swaps'+c,400,key(30))
  assert.equal(s.rpc.length,1)
  s.list=[listed(21,87)]
  s.tx=async()=>mixed(21,87)
  const next=await get('?kind=swaps'+c)
  assert.equal(next.items[0].signature,sig(21))
  assert.equal(next.nextCursor,null)
  assert.deepEqual(s.rpc[1].params,[pool,{commitment:'confirmed',limit:20,before:sig(20)}])
  s.at+=300000
  await get('?kind=swaps'+c,400)
})
test('R12 missing or mismatched evidence never becomes complete empty',async()=>{
  for(const tx of [null,{...mixed(),meta:null},mixed(2),mixed(1,87),
    {...mixed(),meta:{...mixed().meta,logMessages:['Log truncated']}}]){
    const {get,s}=rig()
    s.tx=async()=>tx
    const out=await get()
    assert.equal(out.coverage,'partial')
    assert.deepEqual(out.items,[])
  }
})
test('R12 CLMM calls for a different pool or failed transactions are quiet',async()=>{
  const other=mixed()
  other.meta.loadedAddresses.writable[0]=key(29)
  const ev=other.meta.logMessages[2]
  const buf=Buffer.from(ev.slice(14),'base64')
  raw(key(29)).copy(buf,8)
  other.meta.logMessages[2]='Program data: '+buf.toString('base64')
  for(const tx of [other,{...mixed(),meta:{...mixed().meta,err:{InstructionError:[1,'InvalidArgument']}}}]){
    const {get,s}=rig()
    s.tx=async()=>tx
    assert.deepEqual((await get()).items,[])
    assert.deepEqual((await get(liquidity)).items,[])
  }
})
test('R12 activity wiring leaves legacy numeric Earn responses unchanged',async()=>{
  const f:typeof fetch=async()=>Response.json({success:true,data:{data:[{...row,price:42,tvl:123,day:{volume:8}}]}})
  const a=createEarnRoutes(f,()=>now)
  const b=createEarnRoutes(f,()=>now,{activity:{solanaRpcUrl:rpc}})
  const read=async(api:typeof a)=>{
    const r=await api.request('/raydium/pools')
    assert.equal(r.status,200)
    return await r.json()
  }
  const expected=await read(a) as any
  assert.deepEqual(Object.keys(expected).sort(),['fetchedAt','items','stale'])
  assert.equal(expected.items[0].volume24hUsd,8)
  assert.deepEqual(await read(b),expected)
})

const ray = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R'
const sys = '11111111111111111111111111111111'
const rent = 'SysvarRent111111111111111111111111111111111'

// Confirmed mainnet getTransaction excerpts, ordinary wrapped SOL / RAY.
// Replace keys (including event pubkeys), signatures, slot and time. Keep
// discriminator, numeric fields, compiled CLMM/SPL bytes and account indexes.
// Omit unrelated setup instructions and compute logs.
test('confirmed legacy routed Swap: reverse direction, ordinary SPL Transfer', async () => {
  const { get, s } = rig()
  s.ids = [{ ...row, mintB: { address: ray, decimals: 6 } }]
  const keys = Array.from({ length: 26 }, (_, i) => key(i + 40))
  Object.assign(keys, { 3: key(4), 9: pool, 10: key(5), 18: key(30), 19: clmm, 21: payer, 22: config, 25: token })
  const swap = {
    accounts: [21,22,9,3,10,13,6,7,25,1,12,8,2,11,5,15],
    data: 'wZRp7wZ3cztGnHciYApTpHoerRGZTT1ooKykXnXq5LpXA7QutCsLr6Nt', programIdIndex: 19, stackHeight: 2,
  }
  const log = 'Program data: QMbN6CYIceIBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBG8U2xwAAAAAAAAAAAAAAACah04BAAAAAAAAAAAAAAAAAKVbYI6IsWk2AAAAAAAAAAAER1OR1gAAAAAAAAAAAAAAAof//wAAAAAAAAAAGtYAAAAAAAA='
  s.tx = async () => ({
    slot: 88, version: 'legacy', blockTime: null,
    transaction: { signatures: [sig(1)], message: {
      header: { numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 12, numRequiredSignatures: 1 },
      accountKeys: keys, instructions: [{ programIdIndex: 18, accounts: [17,23,0,19,...swap.accounts], data: '2' }],
    } },
    meta: { err: null, innerInstructions: [{ index: 0, instructions: [
      swap,
      { accounts: [3,13,21], data: '3fJgaYgqsYhd', programIdIndex: 25, stackHeight: 3 },
      { accounts: [6,10,9], data: '3Y3C6xLdvmrF', programIdIndex: 25, stackHeight: 3 },
    ] }], logMessages: [start(keys[18],1),start(clmm,2),log,...transfers(3),end(clmm),end(keys[18])] },
  })
  // Vault 13 took 21,923,738 RAY units. Vault 6 sent 484,119,663 wrapped SOL units.
  const page = await get()
  assert.equal(page.coverage, 'complete')
  assert.deepEqual(page.items, [{
    signature: sig(1), path: '0.0', eventIndex: 0, action: 'swap', slot: 88, time: null,
    actor: payer, amounts: [leg(ray,'21923738','paid'),leg(sol,'484119663','received')],
  }])
})

test('confirmed v0 DecreaseLiquidityV2 with fees, close and readonly lookup keys', async () => {
  const { get, s } = rig()
  s.ids = [{ ...row, mintB: { address: ray, decimals: 6 } }]
  const keys = Array.from({ length: 17 }, (_, i) => key(i + 40))
  Object.assign(keys, { 0: payer, 4: pool, 10: key(25), 12: sys, 13: token, 14: clmm, 16: ray })
  const change = 'Program data: fvCvzp5YmWsBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAYmO//9EO/n/vMQGALw7nwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  const calc = 'Program data: 7XCU5jlUtKK8O58AAAAAAAAAAAAAAAAAY63f6XIA6jsAAAAAAAAAAImO//+3XqgCAAAAAFFEJQAAAAAARwQAAAAAAACpEQAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
  const log = 'Program data: Ot5WOkQyVTgZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGbw7nwAAAAAAAAAAAAAAAAC3XqgCAAAAAFFEJQAAAAAARwQAAAAAAACpEQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
  s.tx = async () => ({
    slot: 88, version: 0, blockTime: null,
    transaction: { signatures: [sig(1)], message: {
      header: { numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 6, numRequiredSignatures: 1 },
      accountKeys: keys, addressTableLookups: [{ accountKey: key(77), readonlyIndexes: [64,5,2,4], writableIndexes: [] }],
      instructions: [
        { programIdIndex: 14, accounts: [0,2,3,4,15,5,6,7,8,1,9,13,19,20,17,16],
          data: '3ub2VK6nWfh8vYB2Gd9wKMGegjWbkYA3xv49H4qxpy1vRTNQfUQDs4T' },
        { programIdIndex: 13, accounts: [1,0,0], data: 'A' },
        { programIdIndex: 14, accounts: [0,10,2,3,12,19,4], data: ix('close_position') },
      ],
    } },
    meta: { err: null, loadedAddresses: { writable: [], readonly: [sol,rent,t22,memo] },
      innerInstructions: [
        { index: 0, instructions: [
          { accounts: [5,17,1,4], data: 'jLkZsGKi6WjRz', programIdIndex: 13, stackHeight: 2 },
          { accounts: [6,16,9,4], data: 'jHm2hmwqke8qs', programIdIndex: 13, stackHeight: 2 },
        ] },
        { index: 2, instructions: [
          { accounts: [2,10,0], data: '6uisGWzpevBq', programIdIndex: 19, stackHeight: 2 },
          { accounts: [2,0,0], data: 'A', programIdIndex: 19, stackHeight: 2 },
          { accounts: [10,0,3], data: 'A', programIdIndex: 19, stackHeight: 2 },
        ] },
      ],
      logMessages: [start(clmm,1),change,calc,...transfers(2),log,end(clmm),start(token,1),end(token),
        start(clmm,1),...Array.from({length:3},()=>[start(t22,2),end(t22)]).flat(),end(clmm)],
    },
  })
  // TransferChecked raw payouts 44,589,822 and 2,446,842 include fees 1,095 and 4,521.
  const page = await get(liquidity)
  assert.equal(page.coverage, 'complete')
  assert.deepEqual(page.items, [{
    signature: sig(1), path: '0', eventIndex: 2, action: 'withdrawal', slot: 88, time: null,
    actor: payer, amounts: [leg(sol,'44588727','received'),leg(ray,'2442321','received')],
  }])
})

test('open variants bind the owner, pool and ticks but never infer a portfolio entry', async () => {
  for (const name of ['open_position', 'open_position_v2', 'open_position_with_token22_nft']) {
    const { get, s } = rig()
    const tx = mixed()
    const keys = tx.transaction.message.accountKeys
    const legacy = name === 'open_position'
    const nft22 = name.endsWith('nft')
    keys.push(rent,sys,'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL','metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')
    const ticks = Buffer.concat([u(60,4),u(120,4)])
    const accounts = [0,7,8,9,...nft22?[]:[10],23,6,5,5,15,1,2,3,4,19,20,12,21,...nft22?[]:[22],...legacy?[]:[13,17,18]]
    tx.transaction.message.instructions = [{
      programIdIndex: 11, accounts, stackHeight: 1,
      data: ix(name,ticks,u(0),u(12,16),u(50),u(0),...legacy?[]:[u(1,1),u(0,1)]),
    }]
    const spend = legacy ? { programIdIndex: 12, accounts: [1,3,0], data: b58(Buffer.concat([u(3,1),u(15)])), stackHeight: 2 }
      : send(1,17,3,0,15,9,2)
    tx.meta.innerInstructions = [{ index: 0, instructions: [
      { programIdIndex: 20, accounts: [0,8], data: '2', stackHeight: 2 },
      spend, { programIdIndex: nft22 ? 13 : 12, accounts: [8,9,23], data: 'A', stackHeight: 2 },
    ] }]
    const nft = nft22 ? t22 : token
    tx.meta.logMessages = [start(clmm,1),start(sys,2),end(sys),start(token,2),end(token),
      event('CreatePersonalPositionEvent',raw(pool),raw(payer),raw(keys[7]),ticks,u(12,16),u(15),u(0),u(0),u(0)),
      start(nft,2),end(nft),end(clmm)]
    s.tx = async () => tx
    const page = await get(liquidity)
    assert.equal(page.coverage, 'complete', name)
    assert.deepEqual(page.items, [{
      signature: sig(1), slot: 88, path: '0', eventIndex: 0, time: 1750000000000,
      actor: payer, action: 'deposit', amounts: [leg(sol,'15','paid')],
    }])
  }
})

test('a one-sided increase omits zeros and cannot borrow proof from the swap', async () => {
  const { get, s } = rig()
  const tx = mixed()
  tx.meta.innerInstructions[1].instructions.shift()
  tx.meta.logMessages.splice(-6,2)
  tx.meta.logMessages[10] = calculation(0,8)
  tx.meta.logMessages.splice(-2,1,event('IncreaseLiquidityEvent',raw(key(25)),u(77,16),u(0),u(8),u(0),u(0)))
  s.tx = async () => tx
  const page = await get(liquidity)
  assert.equal(page.coverage, 'complete')
  assert.deepEqual(page.items[0].amounts, [leg(usdc,'8','paid')])
})

test('multiple position mints, unknown continuity and a changed NFT holder remain withdrawals', async () => {
  const { get, s } = rig()
  s.list = [listed(1), listed(2), listed(3)]
  s.tx = async signature => {
    const tx = removed()
    tx.transaction.signatures[0] = signature
    if (signature === sig(2)) {
      tx.transaction.message.accountKeys[7] = key(33)
      tx.transaction.message.accountKeys[9] = key(34)
      tx.meta.logMessages.splice(-2,1,event('DecreaseLiquidityEvent',raw(key(36)),u(9,16),u(11),u(0),u(3),u(2),
        u(9999),u(0),u(0),u(0),u(0)))
      tx.transaction.message.accountKeys.push(key(37),key(38))
      tx.transaction.message.instructions[0].accounts.push(20,21,17)
      tx.meta.innerInstructions[0].instructions.push(send(20,17,21,19,9999,9,2))
      tx.meta.logMessages.splice(-2,0,start(token,2),end(token))
    }
    if (signature === sig(3)) tx.transaction.message.accountKeys[0] = key(35)
    return tx
  }
  const page = await get(liquidity)
  assert.equal(page.coverage, 'complete')
  assert.deepEqual(page.items.map((i: any) => [i.actor,i.owner,i.action,i.amounts]),
    [payer,payer,key(35)].map(actor => [actor,undefined,'withdrawal',[leg(sol,'11','received')]]))
})

test('spoofs under the router and failed invocations cannot prove swaps', async () => {
  for (const index of [7,8]) {
    const { get, s } = rig()
    const tx = mixed()
    tx.meta.logMessages[index] = 'Program ' + (index === 7 ? clmm : router) + ' failed: test'
    tx.meta.logMessages.splice(1,0,tx.meta.logMessages[2])
    s.tx = async () => tx
    const page = await get()
    assert.equal(page.coverage, 'complete')
    assert.deepEqual(page.items, [])
    assert.equal((await get(liquidity)).items.length, 1)
  }
})

test('ambiguous instructions, transfers, events and lookup keys are gaps', async () => {
  const mutations: ((tx: ReturnType<typeof mixed>) => void)[] = [
    t => { t.meta.innerInstructions[0].instructions[0].data = ix('other') },
    t => { t.meta.innerInstructions[0].instructions[0].data = ix('swap_v2',u(0)) },
    t => { t.meta.innerInstructions[0].instructions[0].accounts[2] = 30 },
    t => { t.meta.innerInstructions[0].instructions[0].accounts[1] = 3 },
    t => { t.meta.innerInstructions[0].instructions[0].stackHeight = 3 },
    t => { t.meta.innerInstructions[0].instructions[1].accounts[3] = 4 },
    t => { t.meta.innerInstructions[0].instructions[1] = send(1,17,3,0,paid,6,3) },
    t => { t.meta.innerInstructions[0].instructions[2] = send(4,18,2,19,1500001,6,3) },
    t => { t.meta.innerInstructions[0].instructions[2].programIdIndex = 13
      t.meta.logMessages.splice(5,2,start(t22,3),end(t22)) },
    t => { t.meta.logMessages.splice(1,0,...t.meta.logMessages.splice(2,1)) },
    t => { const b = Buffer.from(t.meta.logMessages[2].slice(14),'base64')
      b[144] = 2
      t.meta.logMessages[2] = 'Program data: ' + b.toString('base64') },
    t => { t.version = 1 },
    t => { t.transaction.message.addressTableLookups[0].writableIndexes.pop() },
  ]
  for (const mutate of mutations) {
    const { get, s } = rig()
    const tx = mixed()
    mutate(tx)
    s.tx = async () => tx
    const page = await get()
    assert.deepEqual(page.items, [], String(mutate))
    assert.equal(page.coverage, 'partial', String(mutate))
  }
})

function doubleHop(i: number) {
  const tx = mixed(i)
  const swap = tx.meta.logMessages[2]
  const reverse = Buffer.from(swap.slice(14), 'base64')
  reverse[168] = 0
  reverse.writeBigUInt64LE(222n,136)
  tx.transaction.message.instructions = [{
    programIdIndex: 11, stackHeight: 1, data: ix('swap_router_base_in',u(paid),u(1)),
    accounts: [0,1,17,12,13,14, 16,19,2,3,4,18,5,6, 16,19,1,4,3,17,5,6],
  }]
  tx.meta.innerInstructions = [{ index: 0, instructions: [
    send(1,17,3,0,paid,9,2),send(4,18,2,19,1500000,6,2),
    send(2,18,4,0,1500000,6,2),send(3,17,1,19,222,9,2),
  ] }]
  tx.meta.logMessages = [start(clmm,1),swap,...transfers(2),
    'Program data: ' + reverse.toString('base64'),...transfers(2),end(clmm)]
  return tx
}

const swaps = '?kind=swaps'
const resume = (c: string) => swaps + '&cursor=' + encodeURIComponent(c)
test('two hops sharing a path straddle the cap and drain before the next interval', async () => {
  const { get, s } = rig()
  s.list = Array.from({length:20}, (_, i) => listed(i+1))
  s.tx = async signature => {
    const i = raw(signature)[0]
    return i === 20 ? doubleHop(i) : mixed(i)
  }
  const first = await get()
  assert.equal(first.items.length, 20)
  assert.equal(first.coverage, 'complete')
  assert.equal(first.items[19].eventIndex, 1)
  assert.deepEqual(first.items[19].amounts, [leg(usdc,'1500000','paid'),leg(sol,'222','received')])
  const drain = resume(first.nextCursor)
  s.at += 15_000
  s.list = [listed(21)]
  assert.equal((await get()).items[0].signature, sig(21))
  const count = s.rpc.length
  const rest = await get(drain)
  assert.equal(rest.asOf, now)
  assert.equal(rest.items.length, 1)
  assert.equal(rest.items[0].signature, sig(20))
  assert.equal(rest.items[0].eventIndex, 0)
  assert.equal(rest.items[0].path, first.items[19].path)
  assert.deepEqual(await get(drain), rest)
  assert.equal(s.rpc.length, count)
  const next = resume(rest.nextCursor)
  s.list = [listed(20)]
  await get(next,503)
  s.down = true
  await get(next,503)
  s.down = false
  s.list = [listed(22)]
  const last = await get(next)
  assert.equal(last.items[0].signature, sig(22))
  assert.equal(last.nextCursor, null)
  assert.equal((s.rpc.at(-2)!.params[1] as { before: string }).before, sig(20))
})

test('retention is bounded and a forged or evicted token fails before identity I/O', async () => {
  const { get, s } = rig()
  s.list = Array.from({length:20}, (_, i) => ({ ...listed(i+1),err:'AccountInUse' }))
  const first = (await get()).nextCursor
  for (let i = 0; i < 128; i++) {
    const id = key(40+i)
    s.ids = [{...row,id}]
    await get(swaps,200,id)
  }
  const count = s.calls.length
  await get(resume(first),400)
  await get(resume(first + 'x'),400)
  assert.equal(s.calls.length, count)
})

test('partial detail outage preserves siblings, explicit retry recovers and total loss is unavailable', async () => {
  const { get, s } = rig()
  s.list = [listed(1),listed(2)]
  s.tx = async () => { throw Error('upstream details') }
  await get(swaps,503)
  s.tx = async signature => {
    if (signature === sig(2)) throw Error('lost')
    return mixed()
  }
  const partial = await get()
  assert.equal(partial.coverage, 'partial')
  assert.deepEqual(partial.items.map((i: any) => i.signature), [sig(1)])
  s.tx = async signature => mixed(raw(signature)[0])
  assert.equal((await get()).items.length,2)
})

test('fresh expanded lookup shared with detail, stale identity and missing RPC are unavailable', async () => {
  let at = now
  let identities = 0
  let scans = 0
  const read: typeof fetch = async (input,init) => {
    if (String(input) === rpc) {
      scans++
      return Response.json({ jsonrpc:'2.0', id: JSON.parse(String(init?.body)).id, result: [] })
    }
    identities++
    return identities === 1 ? Response.json({ success: true, data: [row] }) : new Response(null,{ status:429 })
  }
  const path = '/raydium/pools/' + pool
  const api = createEarnRoutes(read,()=>at,{ activity: { solanaRpcUrl:rpc } })
  assert.equal((await api.request(path+'?window=24h')).status,200)
  assert.equal((await api.request(path+'/activity'+swaps)).status,200)
  assert.equal(identities,1)
  at += 30_000
  for (const service of [api,api,createEarnRoutes(read,()=>at)]) {
    const response = await service.request(path+'/activity'+swaps)
    assert.equal(response.status,503)
    assert.deepEqual(await response.json(),{error:'unavailable'})
  }
  assert.equal(identities,2)
  assert.equal(scans,1)
})

test('malformed signature replies and foreign JSON-RPC IDs fail closed', async () => {
  for (const result of [null,{},[{}],[listed(1,-1)],[{...listed(1),signature:'wrong'}],Array(21).fill(listed(1))]) {
    const {get,s} = rig()
    s.list = result as unknown[]
    await get(swaps,503)
    assert.equal(s.rpc.length,1)
  }
  for (const method of ['getTransaction','getSignaturesForAddress']) {
    const api = createEarnRoutes(async (input,init) => {
      if (String(input)!==rpc) return Response.json({success:true,data:[row]})
      const q = JSON.parse(String(init?.body))
      return Response.json({jsonrpc:'2.0',id: q.method === method ? 'foreign' : q.id,
        result: q.method === 'getTransaction' ? mixed() : [listed(1)]})
    },()=>now,{activity:{solanaRpcUrl:rpc}})
    const response = await api.request('/raydium/pools/'+pool+'/activity'+swaps)
    assert.equal(response.status,503)
    assert.deepEqual(await response.json(),{error:'unavailable'})
  }
})

test('shared concurrency cap, stalled bodies, queued work, explicit retry and late success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  let release!: () => void
  let started!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const four = new Promise<void>(resolve => { started = resolve })
  const signals: AbortSignal[] = []
  let retry = false
  const api = createEarnRoutes(async (input,init) => {
    if (String(input) !== rpc) return Response.json({ success:true,data:[row] })
    const q = JSON.parse(String(init?.body))
    const reply = (result:unknown) => ({ jsonrpc:'2.0',id:q.id,result })
    if (q.method === 'getSignaturesForAddress') {
      return Response.json(reply(retry ? [listed(9)] : Array.from({length:8},(_,i)=>listed(i+1))))
    }
    calls++
    if (retry) return Response.json(reply(mixed(9)))
    signals.push(init!.signal!)
    const response = Response.json(null)
    response.json = async () => {
      if (calls === 4) started()
      await hold
      return reply(mixed(raw(q.params[0])[0]))
    }
    return response
  },()=>now,{activity:{solanaRpcUrl:rpc}})
  const read = (query: string) => api.request('/raydium/pools/'+pool+'/activity'+query)
  const requests = Promise.all([read(swaps),read(liquidity)])
  await four
  t.mock.timers.tick(8000)
  for (const response of await requests) assert.equal(response.status,503)
  assert.equal(calls,4)
  assert.ok(signals.every(s => s.aborted))
  retry = true
  assert.equal((await (await read(swaps)).json() as any).items[0].signature,sig(9))
  release()
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal((await (await read(swaps)).json() as any).items[0].signature,sig(9))
  assert.equal(calls,5)
})

test('a body completing exactly at the scan deadline cannot publish', async () => {
  const {get,s} = rig()
  s.tx = async () => {
    s.at += 8000
    return mixed()
  }
  await get(swaps,503)
  s.tx = async () => mixed()
  assert.equal((await get()).items.length,1)
})

test('legacy and expanded discovery, Orca and Kamino keep identical responses and reads', async () => {
  async function run(enabled:boolean) {
    const urls: string[] = []
    const numeric = { ...row,price:10,tvl:50,day:{volume:20} }
    const api = createEarnRoutes(async input => {
      const url = new URL(String(input))
      urls.push(url.href)
      if (url.hostname === 'api.orca.so') return Response.json({ data:[] })
      if (url.hostname === 'api.kamino.finance') return Response.json([])
      const data = url.pathname.endsWith('ids') ? [numeric] : { data:[numeric],hasNextPage:false }
      return Response.json({ success:true,data })
    },()=>now,enabled ? { activity:{solanaRpcUrl:rpc} } : undefined)
    const responses = []
    for (const path of ['/raydium/pools','/raydium/pools/'+pool,'/raydium/pools?window=24h',
      '/raydium/pools/'+pool+'?window=24h','/orca/pools','/kamino/reserves']) {
      const res = await api.request(path)
      assert.equal(res.status,200)
      responses.push(await res.json())
    }
    assert.ok(!urls.includes(rpc))
    return { responses, urls }
  }
  assert.deepEqual(await run(true),await run(false))
})

test('a newer confirmed miss invalidates in-flight activity and cached continuations', async () => {
  let missing = false
  let release!: () => void
  let entered!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const reading = new Promise<void>(resolve => { entered = resolve })
  let calls = 0
  const api = createEarnRoutes(async (input, init) => {
    calls++
    if (String(input) !== rpc) return Response.json({success:true,data:[missing ? null : row]})
    const q = JSON.parse(String(init?.body))
    if (calls === 3) { entered(); await hold }
    return Response.json({jsonrpc:'2.0',id:q.id,result:Array.from({length:20},(_,i)=>({...listed(i+1),err:'AccountInUse'}))})
  },()=>now,{activity:{solanaRpcUrl:rpc}})
  const path = '/raydium/pools/' + pool
  const read = (query: string) => api.request(path+'/activity'+query)
  const first = await (await read(swaps)).json() as any
  const pending = read(liquidity)
  await reading
  missing = true
  assert.equal((await api.request(path)).status,404)
  release()
  assert.equal((await pending).status,503)
  assert.equal((await read(resume(first.nextCursor))).status,400)
  assert.equal(calls,4)
})

test('a mismatched principal cannot borrow a transfer from another invocation', async () => {
  const {get,s} = rig()
  const tx = mixed()
  tx.meta.innerInstructions[1].instructions.shift()
  tx.meta.logMessages.splice(-6,2)
  s.tx = async () => tx
  const page = await get(liquidity)
  assert.deepEqual(page.items,[])
  assert.equal(page.coverage,'partial')
  assert.equal((await get()).items.length,1)
})

test('same-call router evidence cannot cross hop boundaries or hide an omitted hop', async () => {
  for (const omit of [true, false]) {
    const { get, s } = rig()
    const tx = doubleHop(1)
    if (omit) {
      tx.meta.logMessages.splice(6,5)
      tx.meta.innerInstructions[0].instructions.splice(2,2)
    } else {
      // Move every token invocation under the second event, retaining the
      // right totals, depth, program and transfer sequence across the call.
      tx.meta.logMessages.splice(2,0,...tx.meta.logMessages.splice(6,1))
    }
    s.tx = async () => tx
    const page = await get()
    assert.equal(page.coverage,'partial')
    assert.deepEqual(page.items.map((i: any) => i.eventIndex), omit ? [0] : [])
  }
})

function calculation(a: number, b: number, feeA = 0, feeB = 0) {
  return event('LiquidityCalculateEvent',u(1000,16),u(1n<<64n,16),u(0,4),
    u(a),u(b),u(feeA),u(feeB),u(0),u(0))
}

test('review: inconsistent fee split cannot turn fees into principal even with matching payout', async () => {
  const { get, s } = rig()
  const tx = removed()
  tx.meta.logMessages.splice(1,0,calculation(11,0,3,2))
  tx.meta.logMessages.splice(-2,1,event('DecreaseLiquidityEvent',raw(key(25)),u(9,16),u(14),u(0),u(0),u(2),
    u(0),u(0),u(0),u(0),u(0)))
  s.list = [listed(1),listed(2)]
  s.tx = async id => id === sig(1) ? tx : mixed(2)
  const page = await get(liquidity)
  assert.equal(page.coverage, 'partial')
  assert.deepEqual(page.items.map((i: any) => i.signature), [sig(2)])
})

test('review: a zero principal leg cannot hide an unmatched vault transfer with or without a calculation', async () => {
  for (const first of [true,false]) {
    for (const calc of [true,false]) {
      const { get, s } = rig()
      const tx = mixed()
      const [a,b] = first ? [0,8] : [5,0]
      tx.meta.logMessages.splice(10,1,...calc ? [calculation(a,b)] : [])
      tx.meta.logMessages.splice(-2,1,event('IncreaseLiquidityEvent',raw(key(25)),u(77,16),u(a),u(b),u(0),u(0)))
      s.tx = async () => tx
      const page = await get(liquidity)
      assert.equal(page.coverage,'partial')
      assert.deepEqual(page.items,[])
      assert.equal((await get()).items.length,1)
    }
  }
})

function sameSlotPages() {
  const { get, s } = rig()
  s.tx = async id => mixed(raw(id)[0])
  function interval(first: number) {
    s.list = Array.from({length:20}, (_, i) => listed(first+i))
  }
  interval(1)
  return { get, s, interval }
}

test('review: repeating a full earlier interval within the same slot cannot loop or consume progress', async () => {
  const { get, s, interval } = sameSlotPages()
  const first = await get()
  interval(21)
  const second = await get(resume(first.nextCursor))
  interval(1)
  const before = s.rpc.length
  await get(resume(second.nextCursor),503)
  assert.equal(s.rpc.length,before+1)
  interval(41)
  const third = await get(resume(second.nextCursor))
  assert.equal(third.items[0].signature,sig(41))
  assert.equal(third.coverage,'complete')
})

test('review: a complete continuation preserves asOf and child token after first page TTL', async () => {
  const { get, s, interval } = sameSlotPages()
  const cursor = resume((await get()).nextCursor)
  interval(21)
  const complete = await get(cursor)
  const count = s.rpc.length
  s.at += 15_000
  assert.deepEqual(await get(cursor),complete)
  assert.equal(s.rpc.length,count)
  s.at += 285_000
  await get(cursor,400)
})

test('review: partial continuation is recoverable without advancing the token', async () => {
  const { get, s, interval } = sameSlotPages()
  const cursor = resume((await get()).nextCursor)
  interval(21)
  const details = s.tx
  s.tx = async id => id === sig(21) ? null : details(id)
  const partial = await get(cursor)
  assert.equal(partial.coverage,'partial')
  assert.equal(partial.items.length,19)
  s.tx = details
  const complete = await get(cursor)
  assert.equal(complete.coverage,'complete')
  assert.equal(complete.items.length,20)
})

test('review: readonly loaded pool cannot prove liquidity or swaps', async () => {
  const { get, s } = rig()
  const tx = mixed()
  const tables = tx.transaction.message.addressTableLookups
  Object.assign(tables[0],{writableIndexes:[],readonlyIndexes:[2]})
  tx.meta.loadedAddresses = Object.assign(tx.meta.loadedAddresses,{writable:[],readonly:[pool]})
  s.tx = async () => tx
  for (const tab of [liquidity,swaps]) {
    const page = await get(tab)
    assert.equal(page.coverage,'partial')
    assert.deepEqual(page.items,[])
  }
})

test('review: a static readonly token vault cannot prove a transfer', async () => {
  const { get, s } = rig()
  const tx = mixed()
  tx.transaction.message.header.numReadonlyUnsignedAccounts = 15 // account 4 starts the readonly region
  s.tx = async () => tx
  for (const tab of [liquidity,swaps]) {
    const page = await get(tab)
    assert.equal(page.coverage,'partial')
    assert.deepEqual(page.items,[])
  }
})

test('review: newer miss between detail lookup and activity registration invalidates the read', async () => {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  let reads = 0
  let rpcCalls = 0
  const app = createEarnRoutes(async (input,init) => {
    if (String(input) !== rpc) {
      const first = reads++ === 0
      await wait
      return Response.json({success:true,data:[first ? row : null]})
    }
    rpcCalls++
    const q = JSON.parse(String(init?.body))
    return Response.json({jsonrpc:'2.0',id:q.id,result:q.method === 'getTransaction' ? mixed() : [listed(1)]})
  },()=>now,{activity:{solanaRpcUrl:rpc}})
  const pending = app.request('/raydium/pools/'+pool+'/activity'+swaps)
  const miss = app.request('/raydium/pools?q='+pool)
  release()
  assert.deepEqual((await (await miss).json() as any).items,[])
  const response = await pending
  assert.equal(response.status,503)
  assert.deepEqual(await response.json(),{error:'unavailable'})
  assert.equal(rpcCalls,0)
})

test('an extra payout after the liquidity event leaves a gap', async () => {
  const { get, s } = rig()
  const tx = removed()
  tx.meta.innerInstructions[0].instructions.push(send(3,17,1,19,1,9,2))
  tx.meta.logMessages.splice(-1,0,start(token,2),end(token))
  s.tx = async () => tx
  const page = await get(liquidity)
  assert.equal(page.coverage,'partial')
  assert.deepEqual(page.items,[])
})

test('refreshing optional price preserves active history but changing the pool config invalidates it', async () => {
  for (const changed of [false, true]) {
    let at = now
    let release!: () => void
    let begin!: () => void
    const wait = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { begin = resolve })
    const app = createEarnRoutes(async (input,init) => {
      if (String(input) !== rpc) {
        const config = changed && at !== now ? { ...row.config, id:key(55) } : row.config
        return Response.json({success:true,data:[{...row,config,price:at === now ? null : 20}]})
      }
      const q = JSON.parse(String(init?.body))
      begin()
      await wait
      return Response.json({jsonrpc:'2.0',id:q.id,result:q.method === 'getTransaction' ? mixed() : [listed(1)]})
    },()=>at,{activity:{solanaRpcUrl:rpc}})
    const path = '/raydium/pools/'+pool
    assert.equal((await app.request(path+'?window=24h')).status,200)
    at += 29_999
    const activity = app.request(path+'/activity'+swaps)
    await started
    at++
    assert.equal((await app.request(path+'?window=24h')).status,200)
    release()
    const response = await activity
    assert.equal(response.status,changed ? 503 : 200)
    if (!changed) assert.equal((await response.json() as any).items.length,1)
  }
})

test('evicting a detail during an active scan is harmless unless a newer lookup revokes it', async () => {
  for (const revoke of [false, true]) {
    let release!: () => void
    let begin!: () => void
    const wait = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { begin = resolve })
    let rpcCalls = 0
    let missing = false
    const app = createEarnRoutes(async (input,init) => {
      if (String(input) !== rpc) {
        const id = new URL(String(input)).searchParams.get('ids')
        return Response.json({success:true,data:[missing ? null : {...row,id}]})
      }
      rpcCalls++
      const q = JSON.parse(String(init?.body))
      if (q.method === 'getTransaction') {
        begin()
        await wait
        return Response.json({jsonrpc:'2.0',id:q.id,result:mixed()})
      }
      return Response.json({jsonrpc:'2.0',id:q.id,result:[listed(1)]})
    },()=>now,{activity:{solanaRpcUrl:rpc}})
    const path = '/raydium/pools/'
    const pending = app.request(path+pool+'/activity'+swaps)
    await started
    for (let i = 0; i < 128; i++) {
      assert.equal((await app.request(path+key(40+i)+'?window=24h')).status,200)
    }
    if (revoke) {
      missing = true
      assert.equal((await app.request(path+pool+'?window=24h')).status,404)
    }
    release()
    const response = await pending
    assert.equal(response.status,revoke ? 503 : 200)
    if (!revoke) assert.equal((await response.json() as any).items.length,1)
    assert.equal(rpcCalls,2)
  }
})

test('an increasing slot within the signature response cannot establish a continuation boundary', async () => {
  const { get, s, interval } = sameSlotPages()
  s.list[18] = listed(19,87)
  s.tx = async id => mixed(raw(id)[0], id === sig(19) ? 87 : 88)
  await get(swaps,503)
  assert.equal(s.rpc.length,1)
  interval(1)
  s.list.splice(18,2,listed(20),listed(21))
  const first = await get()
  assert.deepEqual(first.items.slice(-2).map((i: any) => i.signature),[sig(20),sig(21)])
  const cursor = resume(first.nextCursor)
  s.list = [listed(19,87),listed(22)]
  const before = s.rpc.length
  await get(cursor,503)
  assert.equal(s.rpc.length,before+1)
  s.list = [listed(22),listed(19,87)]
  const last = await get(cursor)
  assert.deepEqual(last.items.map((i: any) => i.signature),[sig(22),sig(19)])
  assert.equal(last.nextCursor,null)
})
