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
test('spot cursors preserve the exact coin, story and time range',()=>{
  const slug='a'.repeat(128)
  const instrument='coin:wrapped-'+'a'.repeat(88)
  const params=new URLSearchParams(raw)
  params.set('instrumentId',instrument)
  const req=markerRequest(slug,params)!
  assert.equal(req.query.get('symbol'),'eq.'+instrument)
  const page=markerPage(req.scope,Array(51).fill(row))
  params.set('cursor',page.nextCursor!)
  assert.ok(markerRequest(slug,params)?.query.get('or')?.includes('marker_id.gt.'+row.marker_id))
  assert.equal(markerRequest('btc',params),null)
  for(const [field,value] of [['instrumentId','BTC'],['instrumentId','coin:bitcoin'],['to','2026-01-03T00:00:00Z']] as const){
    const changed=new URLSearchParams(params)
    changed.set(field,value)
    assert.equal(markerRequest(slug,changed),null)
  }
  params.delete('cursor')
  for(const bad of ['coin:','coin:Bitcoin','coin:-btc','coin:bitcoin,eth','coin:solana:pool',instrument+'a']){
    params.set('instrumentId',bad)
    assert.equal(markerRequest(slug,params),null)
  }
})
test('spot markers require a public story and its own asset link, then read only the spot view',async()=>{
  let visible=true
  let unavailable=false
  let reads=0
  const app=createStoryRoutes({supabaseUrl:'https://example.test',serviceRoleKey:'service',fetch:async input=>{
    const url=new URL(String(input))
    if(url.pathname.endsWith('/entities'))return Response.json([{id,slug:'btc',name:'BTC'}])
    if(url.pathname.endsWith('/public_story_items')){
      assert.equal(url.searchParams.get('limit'),'1')
      assert.equal(url.searchParams.get('main_entity_id'),'eq.'+id)
      return Response.json(visible?[{id}]:[])
    }
    if(url.pathname.endsWith('/entity_assets')){
      assert.equal(url.searchParams.get('entity_id'),'in.('+id+')')
      return Response.json([{entity_id:id,asset_key:'bitcoin',rank:1}])
    }
    reads++
    assert.ok(url.pathname.endsWith('/story_spot_markers'))
    assert.equal(url.searchParams.get('symbol'),'eq.coin:bitcoin')
    assert.equal(url.searchParams.get('entity_id'),'eq.'+id)
    assert.deepEqual(url.searchParams.getAll('occurred_at'),['gte.2026-01-01T00:00:00Z','lt.2026-01-02T00:00:00Z'])
    return unavailable ? new Response(null,{status:503}) : Response.json([row])
  }})
  const path='/btc/markers?'+raw.replace('BTC','coin:bitcoin')
  const response=await app.request(path)
  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),markerPage('unused',[row]))
  assert.equal((await app.request(path.replace('bitcoin','ethereum'))).status,404)
  visible=false
  assert.equal((await app.request(path)).status,404)
  assert.equal(reads,1)
  visible=true
  unavailable=true
  assert.equal((await app.request(path)).status,503)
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
