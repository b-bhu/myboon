import test from 'node:test'
import assert from 'node:assert/strict'
import {confirmedEvents,historyPager,mergeEvents} from './wallet-history.js'
const address='1'.repeat(32)
const tx={blockTime:1,transaction:{message:{accountKeys:[{pubkey:address}]}},meta:{err:null,fee:5,preBalances:[100],postBalances:[80],preTokenBalances:[],postTokenBalances:[]}}
test('chain evidence separates the native fee from the transfer and preserves distinct fills',()=>{
  const {events}=confirmedEvents(address,'sig',tx)
  assert.deepEqual(events.map(e=>e.legs[0].deltaRaw),['-15','-5'])
  const fill={tx:'sig2',at:events[0].at,kind:'swap' as const,id:'f1',legs:events[0].legs}
  const merged=mergeEvents(events,[fill,fill,{...fill,id:'f2'},{...fill,id:'transfer',kind:'transfer'}])
  assert.equal(merged.length,4)
  assert.equal(merged.filter(e=>e.status==='confirmed').length,2)
  assert.throws(()=>confirmedEvents(address,'bad',{...tx,meta:{...tx.meta,err:{}}}))
})
test('pagination binds snapshots to wallet, window and holding',()=>{
  const page=historyPager()
  const p={solana:address,from:'from',to:'to'}
  const event=confirmedEvents(address,'sig',tx).events[0]
  const first=page(p,undefined,{events:Array.from({length:41},(_,i)=>({...event,id:String(i)})),asOf:'now',gaps:[]})!
  assert.equal(first.events.length,40)
  assert.equal(page({...p,assetKey:'other'},first.nextCursor!),null)
  assert.equal(page({...p,solana:'other'},first.nextCursor!),null)
  assert.equal(page(p,first.nextCursor!)?.events[0].id,'40')
  assert.equal(page(p,'expired'),null)
})
