import test from 'node:test'
import assert from 'node:assert/strict'
import { createStoryRoutes } from './routes.js'
import { markerPage, markerRequest } from './markers.js'

const id='01a17278-acb3-7ccd-8ec1-4a9d8baf672f'
const raw='from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z&instrumentId=BTC'
const row={marker_id:'update:'+id,occurred_at:'2026-01-01T13:00:00Z',marker_text:'News',development_id:id,update_id:id}
test('marker identity uses explicit links, retaining equal-time events and scope-bound cursors',()=>{
  const req=markerRequest('btc',new URLSearchParams(raw))!
  const page=markerPage(req.scope,[row,{...row,marker_id:'development:'+id,update_id:null},...Array(49).fill(row)])
  assert.equal(page.items[0]?.developmentId,id)
  assert.equal(page.items[0]?.updateId,id)
  assert.equal(page.items[1]?.kind,'development')
  const params=new URLSearchParams(raw+'&cursor='+page.nextCursor)
  assert.ok(markerRequest('btc',params)?.query.get('or')?.includes('marker_id.gt.'))
  assert.equal(markerRequest('other',params),null)
})
test('markers read the selected instrument and independent time window, rejecting bad input and unavailable reads',async()=>{
  const app=createStoryRoutes({supabaseUrl:'https://example.test',serviceRoleKey:'service',fetch:async input=>{
    const url=new URL(String(input))
    if(url.pathname.endsWith('entities'))return Response.json([{id,slug:'btc',name:'BTC'}])
    if(url.pathname.endsWith('public_story_items')){
      assert.equal(url.searchParams.get('limit'),'1')
      assert.equal(url.searchParams.get('main_entity_id'),'eq.'+id)
      return Response.json([{id}])
    }
    if(url.pathname.endsWith('entity_markets'))return Response.json([{entity_id:id,symbol:'BTC'}])
    assert.equal(url.searchParams.get('symbol'),'eq.BTC')
    assert.equal(url.searchParams.getAll('occurred_at').length,2)
    return Response.json([row])
  }})
  assert.equal((await app.request('/btc/markers?'+raw)).status,200)
  assert.equal((await app.request('/btc/markers?'+raw.replace('BTC','ETH'))).status,404)
  assert.equal((await app.request('/btc/markers?'+raw+'&cursor=bad')).status,400)
})
