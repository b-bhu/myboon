import test from 'node:test'
import assert from 'node:assert/strict'
import type {Holding,WalletEvent} from '@myboon/shared/wallet-summary'
import {acquisition} from './trading-result.js'
const holding={assetKey:'a',quantityRaw:'2',decimals:0,valueUsd:'22'} as Holding
function event(amount:string,value:string,at:string):WalletEvent{
  return {at,id:at,tx:at,kind:'swap',sources:['chain'],status:'confirmed',legs:[{assetKey:'a',deltaRaw:amount,decimals:0,usd:value}]}
}
test('weighted acquisition includes known direct fees and a partial disposal, preserving zero',()=>{
  const buy=event('4','40','2026-01-01')
  const sell=event('-2','23','2026-01-02')
  const fee:WalletEvent={...buy,kind:'fee',legs:[{assetKey:'fee',deltaRaw:'-4',decimals:0,usd:'-4'}]}
  const result=acquisition(holding,[sell,buy,fee],true)!
  assert.equal(Number(result.acquisitionUsd),11)
  assert.equal(Number(result.realizedUsd),1)
  assert.equal(result.unrealizedUsd,'0.000000000000')
  assert.equal(acquisition(holding,[{...buy,kind:'transfer'},sell],true),null)
  assert.equal(acquisition(holding,[buy,sell],false),null)
})
