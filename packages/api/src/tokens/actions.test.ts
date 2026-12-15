import assert from 'node:assert/strict'
import test from 'node:test'
import { SOL_MINT } from '@myboon/shared/latest-updates'
import { createTokenActions } from './actions.js'

const other = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const path = '/'+SOL_MINT+'/actions?venue='
const row = (mint: string) => ({ mint, verified: true, name: null, symbol: 'SOL', decimals: null, iconUrl: null })

test('verified token actions stay bound to the selected mint and recheck eligibility on every read', async () => {
  let count = 0
  const results = [[row(SOL_MINT)], [row(other)], [row(SOL_MINT),row(SOL_MINT)], [{...row(SOL_MINT),verified:false}], []]
  const api = createTokenActions({ lookup: async () => results[count++], phoenix: async () => { throw Error() } })
  const res = await api.request(path+'jupiter')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const data = await res.json()
  assert.equal(data.mint, SOL_MINT)
  assert.deepEqual(data.actions.map((a:{kind:string,mint:string})=>[a.kind,a.mint]), [['swap',SOL_MINT],['spot',SOL_MINT]])
  for (let i=1;i<results.length;i++) assert.deepEqual((await (await api.request(path+'jupiter')).json()).actions, [])
})

test('no symbol fallback, malformed requests make no calls and a Jupiter outage leaves Phoenix independent', async () => {
  let calls = 0
  const api = createTokenActions({ lookup: async () => { throw Error() }, phoenix: async symbol => {
    assert.equal(symbol, 'SOL')
    return ++calls === 1
  } })
  for (const url of [path+'phoenix&venue=phoenix', path+'other',path+'phoenix&symbol=BTC','/bad/actions?venue=jupiter'])
    assert.equal((await api.request(url)).status,400)
  assert.deepEqual((await (await api.request('/'+other+'/actions?venue=phoenix')).json()).actions,[])
  assert.equal(calls,0)
  assert.equal((await api.request(path+'jupiter')).status,503)
  assert.equal((await (await api.request(path+'phoenix')).json()).actions[0].symbol,'SOL-PERP')
  assert.deepEqual((await (await api.request(path+'phoenix')).json()).actions,[])
})
