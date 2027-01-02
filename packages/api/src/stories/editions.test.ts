import assert from 'node:assert/strict'
import test from 'node:test'
import type { StoryEditionFields, StoryItem, StoryItemResponse } from '@myboon/shared/stories'
import { createStoryRoutes } from './routes.js'
import { storyAssets, storyInstruments } from './edition-assets.js'

const id = (n:number) => '01a17278-acb3-7ccd-8ec1-4a9d8baf673'+n
const entityId = id(0), itemId = id(1), older = id(2), latestId = id(3)
const event = '2026-07-04T12:34:56.123987+00:00'
const at = Date.parse(event), hour = 3600_000, now = at+3*hour
const self = 'item:'+itemId+':22'
const signal = 'f'.repeat(64)
const entity = {id:entityId,name:'Orchard',slug:'orchard',type:'organization',image:null}
const primary = {assetId:id(4),role:'primary',name:'Alpha',symbol:'ONE',type:'crypto'}
const related = {assetId:id(5),role:'secondary',name:'Beta',symbol:'ONE',type:'stock',sourceItemId:older,
  category:'reaction',reason:'Counterparty',observedAt:new Date(at-hour).toISOString(),expiresAt:new Date(now+hour).toISOString()}
const expired = {...related,assetId:id(6),expiresAt:new Date(now).toISOString()}
const originalTitle = 'Orchard expansion', originalText = 'The board approved the expansion.'
const context = 'The board met in June.'
const observation = 'ONE spot price was 10 USD.'
const identity = {entityId,itemId,revision:'22'}
const history = {id:'history:'+older,entityId,itemId:older,revision:'7',kind:'history',text:context,
  sourceId:'history-signal',provider:'atlas',reference:'item:'+older,observedAt:at-hour,publishedAt:at-hour,availableAt:at-hour}
const price = {...identity,id:'measurement',kind:'measurement',sourceId:id(4),provider:'coingecko',
  reference:'private-provider-reference',instrument:'ONE spot',value:10,unit:'USD',metric:'price',period:'instant',
  observedAt:at,publishedAt:at,availableAt:at+1,from:at,through:at,raw:'private-response'}
const report = {
  ...identity,eventAt:at,sourceIds:[signal],recordedAt:at+100,cutoff:at+200,promptVersion:'feed-item-v1',
  headline:originalTitle,summary:originalText+' '+observation,context,
  claims:[
    {section:'headline',text:originalTitle,evidenceIds:[self]},
    {section:'summary',text:originalText,evidenceIds:[self]},
    {section:'summary',text:observation,evidenceIds:[price.id]},
    {section:'context',text:context,evidenceIds:[history.id]},
  ],
  cited:[history,price],model:'private-model',raw:'private-signal',
}
const source = {sourceId:signal,provider:'Wire',reference:'https://news.example/press/1',
  publishedAt:at,availableAt:at+10}
const prior = {itemId:older,revision:'7',sourceId:history.sourceId,provider:'Paper',
  reference:'https://paper.example/board',publishedAt:at-hour,availableAt:at-hour}
const row = {entity_id:entityId,item_id:itemId,revision:'22',occurred_at:event,original_title:originalTitle,
  original_text:originalText,origin:source,history_origins:[prior],report,current_assets:[expired,related,primary],
  item_assets:[expired,primary],image_url:'https://news.example/banner.jpg'}
const direct = '/orchard/items/'+itemId
const legacy = '/legacy/'+latestId
const mapping = {latest_id:latestId,story_slug:'orchard',item_id:itemId}

function fake(options:{
  enabled?:boolean, rows?:unknown[], mapping?:unknown[], entities?:unknown[], outage?:boolean, total?:number
  reports?:(params:URLSearchParams)=>unknown[]
} = {}) {
  const requests: URL[] = []
  const app = createStoryRoutes({
    supabaseUrl:'https://db.example',serviceRoleKey:'test-key',now:()=>now,itemEditions:options.enabled,
    fetch:async(input,init)=>{
      const url = new URL(String(input))
      requests.push(url)
      assert.equal(init?.method ?? 'GET','GET')
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('Accept-Profile'),'atlas')
      if (url.pathname.endsWith('/entities')) return Response.json(options.entities ?? [entity])
      if (options.outage) return new Response('private-provider-error',{status:503})
      if (url.pathname.endsWith('/story_latest_destinations')) return Response.json(options.mapping ?? [mapping])
      if (url.pathname.endsWith('/story_item_reports')) {
        const rows = options.rows ?? [row]
        const data = options.reports?.(url.searchParams) ?? rows
        if (headers.has('Prefer')) {
          assert.equal(headers.get('Prefer'),'count=exact')
          assert.equal(headers.has('Range'),false)
          assert.equal(url.searchParams.get('offset'),'0')
          return Response.json(data,{headers:{'Content-Range':'0-0/'+(options.total ?? rows.length)}})
        }
        return Response.json(data)
      }
      if (url.pathname.endsWith('/public_story_items')) return Response.json([
        {id:itemId,title:originalTitle,summary:originalText,occurred_at:event},
      ],{headers:{'Content-Range':'0-0/1'}})
      if (url.pathname.endsWith('/entity_markets')) return Response.json([])
      throw new Error('Unexpected read '+url.pathname)
    },
  })
  return {app,requests}
}

test('edition reads default off, can be enabled and rolled back without changing the legacy resolver',async()=>{
  const previous = process.env.STORY_ITEM_EDITIONS
  try {
    delete process.env.STORY_ITEM_EDITIONS
    const {app,requests} = fake()
    const old = await (await app.request('/orchard')).json() as {story:object;events:object[]}
    assert.ok(!('currentAssets' in old.story))
    assert.ok(!('report' in old.events[0]))
    assert.equal((await app.request(direct)).status,404)
    assert.ok(!requests.some(u => u.pathname.endsWith('/story_item_reports')))
    process.env.STORY_ITEM_EDITIONS='true'
    const enabled = await (await app.request('/orchard')).json() as {events:StoryItem[]}
    assert.equal(enabled.events[0].report?.headline,originalTitle)
    process.env.STORY_ITEM_EDITIONS='false'
    assert.deepEqual(await (await app.request('/orchard')).json(),old)
    assert.equal((await app.request(legacy)).status,200)
  } finally {
    if (previous === undefined) delete process.env.STORY_ITEM_EDITIONS
    else process.env.STORY_ITEM_EDITIONS=previous
  }
})

for (const [title,summary,expected] of [
  ['\u00a0',originalText,originalText],
  [originalTitle,'\u00a0',originalTitle],
  ['\u00a0','\ufeff',null],
] as const) {
  test('Unicode whitespace cannot break a Story page or exact lookup: '+String(expected),async()=>{
    const {app}=fake({enabled:true,rows:[{...row,original_title:title,original_text:summary,report:null}]})
    const page=await app.request('/orchard')
    const exact=await app.request(direct)
    assert.equal(page.status,200)
    assert.equal(exact.status,200)
    const {item}=await exact.json() as StoryItemResponse
    assert.equal(item.originalTitle,expected ?? 'Update')
    assert.equal(item.text,expected ?? 'This update has no text.')
    assert.deepEqual((await page.json() as {events:StoryItem[]}).events,[item])
  })
}

test('only selected public items get reports, with one current asset read and stable database order',async()=>{
  const records = Array.from({length:32},(_,i)=>({
    ...row,item_id:itemId.slice(0,-3)+(100-i).toString().padStart(3,'0'),report:null,
    original_text:'Entry '+i,occurred_at:i<2 ? event : '2025-01-01T00:00:00.123986+00:00',
  }))
  for (const offset of [0,15,30,45]) {
    const reads:URLSearchParams[] = []
    const {app} = fake({enabled:true,total:records.length,reports:params=>{
      reads.push(params)
      const start = Number(params.get('offset'))
      const filter = params.get('item_id')
      const result = filter ? records.filter(r=>filter.includes(r.item_id)).reverse()
        : records.slice(start,start+Number(params.get('limit')))
      const fields = params.get('select')!.split(',')
      return result.map(r=>Object.fromEntries(Object.entries(r).filter(([name])=>fields.includes(name))))
    }})
    const response = await app.request('/orchard?offset='+offset)
    assert.equal(response.status,200)
    const page = await response.json() as {events:StoryItem[],pagination:{limit:number,nextOffset:number|null},
      story:StoryEditionFields & {latestDevelopment:string}}
    const visible = records.slice(offset,offset+15)
    assert.equal(page.pagination.limit,15)
    assert.equal(page.pagination.nextOffset,offset<30 ? offset+15 : null)
    assert.deepEqual(page.events.map(i=>i.id),visible.map(r=>r.item_id))
    assert.equal(page.story.latestDevelopment,'Entry 0')
    assert.equal(page.story.currentAssets[0].assetId,primary.assetId)
    const projected:string[] = []
    for (const params of reads) {
      assert.equal(params.get('entity_id'),'eq.'+entityId)
      assert.equal(params.get('occurred_at'),'not.is.null')
      const fields = params.get('select')!.split(',')
      if (!params.has('item_id')) {
        assert.deepEqual(fields,['entity_id','item_id','revision','occurred_at'])
        assert.equal(params.get('order'),'occurred_at.desc,item_id.desc')
        continue
      }
      assert.ok(!params.has('offset') && !params.has('order'))
      if (fields.includes('current_assets')) assert.equal(params.get('item_id'),'eq.'+records[0].item_id)
      if (fields.includes('report')) {
        assert.ok(fields.includes('item_assets') && fields.includes('history_origins'))
        projected.push(...records.filter(r=>params.get('item_id')!.includes(r.item_id)).map(r=>r.item_id))
      }
    }
    assert.equal(reads.filter(r=>r.get('select')!.includes('current_assets')).length,1)
    assert.equal(reads.filter(r=>!r.has('item_id')).length,offset ? 2 : 1)
    assert.deepEqual(projected,visible.map(r=>r.item_id))
  }
})

test('logs only stage and category when a Story request fails',async t=>{
  const warn = t.mock.method(console,'warn',()=>{})
  for (const kind of ['timeout','incomplete','revision-changed']) {
    const {app} = fake({enabled:true,reports:params=>{
      if (!params.has('item_id')) return [row]
      if (kind==='timeout') throw new DOMException('private URL','TimeoutError')
      return kind==='incomplete' ? [] : [{...row,revision:'23'}]
    }})
    assert.equal((await app.request('/orchard')).status,503)
    assert.deepEqual(warn.mock.calls.at(-1)?.arguments,['[stories] detail unavailable',{stage:'newest',reason:kind}])
  }
  assert.equal(warn.mock.calls.length,3)
})

test('a withdrawn, duplicated, edited or foreign item between page reads fails closed',async()=>{
  for (const changed of [[],[row,row],[{...row,entity_id:older}],[{...row,item_id:older}],
    [{...row,revision:'23'}],[{...row,occurred_at:event.replace('987','988')}]]) {
    const {app} = fake({enabled:true,reports:params=>params.has('item_id') ? changed : [row]})
    const result = await app.request('/orchard')
    assert.equal(result.status,503)
    assert.deepEqual(await result.json(),{error:'Unable to load Stories'})
  }
  const empty = fake({enabled:true,rows:[]})
  assert.equal((await empty.app.request('/orchard')).status,404)
})

test('page and exact lookup return the same revision, public citations and distinct asset contexts',async()=>{
  const {app,requests} = fake({enabled:true,total:38})
  const response = await app.request('/orchard?limit=1&offset=27')
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'no-store')
  const page = await response.json() as {story:StoryEditionFields,events:StoryItem[],pagination:unknown}
  assert.equal(page.story.entityId,entityId)
  assert.deepEqual(page.story.currentAssets.map(a => a.assetId),[primary.assetId,related.assetId])
  assert.deepEqual(page.pagination,{limit:1,offset:27,total:38,hasMore:true,nextOffset:28})
  const [item] = page.events
  assert.deepEqual(item.itemAssets.map(a => a.assetId),[primary.assetId,expired.assetId])
  assert.equal(item.id,itemId)
  assert.equal(item.itemId,itemId)
  assert.equal(item.revision,'22')
  assert.equal(item.originalTitle,originalTitle)
  assert.equal(item.text,originalText)
  assert.equal(item.eventAt,event)
  assert.equal(item.imageUrl,row.image_url)
  assert.equal(item.imageKind,'content')
  assert.deepEqual(item.report,{itemId,revision:'22',headline:originalTitle,summary:report.summary,context})
  assert.deepEqual(item.sources.map(s=>[s.kind,s.itemId,s.revision,s.publisher,s.link]),[
    ['original',itemId,'22','Wire',source.reference],
    ['measurement',itemId,'22','coingecko',null],
    ['history',older,'7','Paper',prior.reference],
  ])
  assert.deepEqual(item.sources[1].measurement,{instrument:price.instrument,metric:'price',unit:'USD',period:'instant',
    value:10,from:new Date(at).toISOString(),through:new Date(at).toISOString()})
  assert.doesNotMatch(JSON.stringify(page),/private-|sourceId|sourceIds|claims|history-signal|promptVersion|test-key|f{64}/)
  assert.ok(requests.some(u=>u.searchParams.get('offset')==='27' && u.searchParams.get('order')==='occurred_at.desc,item_id.desc'))
  const first = requests.length
  const exact = await app.request(direct)
  assert.equal(exact.status,200)
  assert.deepEqual(await exact.json(),{storySlug:'orchard',entityId,currentAssets:page.story.currentAssets,item})
  assert.deepEqual(requests.slice(first).map(u=>u.pathname),['/rest/v1/entities','/rest/v1/story_item_reports'])
  const params = requests.at(-1)!.searchParams
  assert.equal(params.get('entity_id'),'eq.'+entityId)
  assert.equal(params.get('item_id'),'eq.'+itemId)
  assert.equal(params.get('offset'),null)
  assert.notEqual(params.get('select'),'*')
})

test('market origin and later news share one item without publishing raw references or repeating measurements',async()=>{
  const marketId = 'market:'+'a'.repeat(64)
  const move = {...price,kind:'measurement',id:marketId,sourceId:marketId,
    instrument:'ONE spot',metric:'change',unit:'%',period:'1h',from:at-hour}
  const news = {...identity,...source,kind:'news',correction:false,observedAt:at,
    availableAt:at+hour,text:'private-signal'}
  const measured = 'ONE spot change (1h) was 10%.'
  const edition = {...report,sourceIds:[marketId],cited:[history,move],summary:originalText+' '+measured,
    claims:report.claims.map(c=>c.text===observation ? {...c,text:measured,evidenceIds:[marketId]} : c)}
  const origin = {...source,sourceId:marketId,provider:move.provider,reference:null,support:[move,news]}
  const {app} = fake({enabled:true,rows:[{...row,origin,report:edition}]})
  const {item} = await (await app.request(direct)).json() as StoryItemResponse
  assert.equal(item.report?.headline,originalTitle)
  assert.equal(item.eventAt,event)
  assert.deepEqual(item.sources.map(s=>[s.kind,s.publisher,s.link]),[
    ['original',move.provider,null],['measurement',move.provider,null],
    ['history','Paper',prior.reference],['fact','Wire',source.reference],
  ])
  assert.equal(item.sources.at(-1)?.availableAt,new Date(at+hour).toISOString())
  assert.doesNotMatch(JSON.stringify(item),/private-|market:|sourceId|promptVersion|f{64}/)
})

test('news-first item gains late market evidence only for this entity and revision without a new report',async()=>{
  const id = 'market:'+'e'.repeat(64)
  const move = {...price,id,sourceId:id,metric:'change',unit:'%',period:'4h',from:at-4*hour,availableAt:at+hour}
  const correction = {...identity,...source,kind:'news',correction:true,sourceId:'wire-article',
    observedAt:at,reference:'https://wire.example/?token=private'}
  const invalid = [ {itemId:older}, {entityId:older}, {revision:'21'}, {from:at}, {availableAt:now+1},
    {provider:'unverified'}, {observedAt:at-1}, {period:'8h'} ]
  for (const support of [[move,correction],...invalid.map(change=>[{...move,...change}])]) {
    const {app} = fake({enabled:true,rows:[{...row,origin:{...source,support}}]})
    const {item} = await (await app.request(direct)).json() as StoryItemResponse
    assert.equal(item.report?.summary,report.summary)
    assert.equal(item.sources[0].publisher,'Wire')
    if (support.length === 2) {
      assert.equal(item.sources.length,5)
      assert.equal(item.sources[3].measurement?.value,move.value)
      assert.equal(item.sources[4].label,'Correction')
      assert.equal(item.sources[4].link,null)
    } else assert.equal(item.sources.length,3)
    assert.doesNotMatch(JSON.stringify(item),/private-|market:|sourceId|token|unverified/)
  }
})

test('a stale or malformed edition retains only the visible original item and its source',async()=>{
  for (const update of [
    {report:null}, {report:{...report,entityId:older}}, {report:{...report,itemId:older}},
    {report:{...report,revision:'21'}}, {report:{...report,eventAt:at+1}},
    {report:{...report,sourceIds:['other']}}, {report:{...report,summary:'Unbound update'}},
    {report:{...report,cited:[history,{...price,itemId:older}]}},
    {report:{...report,cited:[history,{...price,revision:'21'}]}},
    {report:{...report,cited:[history,{...price,entityId:older}]}},
    {report:{...report,cited:[history,{...price,availableAt:at+300}]}},
    {history_origins:[]},{history_origins:[{...prior,revision:'9'}]},
    {history_origins:[{...prior,sourceId:'other'}]},
  ]) {
    const {app} = fake({enabled:true,rows:[{...row,...update}]})
    const result = await (await app.request(direct)).json() as StoryItemResponse
    assert.equal(result.item.text,originalText)
    assert.equal(result.item.report,null)
    assert.deepEqual(result.item.sources.map(s=>s.link),[source.reference])
    assert.doesNotMatch(JSON.stringify(result),/in June|private-|Unbound update|coingecko/)
  }
})

test('private, malformed and credential-bearing links stay out while labels survive',async()=>{
  for (const reference of ['javascript:alert(1)','http://news.example','https://127.1/a','https://[::1]/a',
    'https://user:pass@news.example/a','https://wire.example/page?token=private','https://host.local/a',
    'https://news.example/page?url=https://private.example','https://news.example/#token']) {
    const {app} = fake({enabled:true,rows:[{...row,origin:{...source,reference},image_url:'http://news.example/a'}]})
    const {item} = await (await app.request(direct)).json() as StoryItemResponse
    assert.equal(item.sources[0].link,null)
    assert.equal(item.sources[0].publisher,'Wire')
    assert.equal(item.imageUrl,null)
    assert.equal(item.imageKind,null)
  }
})

for (const image_url of ['https://user:synthetic@news.example/a.jpg','https://news.example/a.jpg?token=synthetic',
  'https://127.0.0.1/a.jpg','https://images.internal/a.jpg','https://news.example/a.jpg#synthetic']) {
  test('rejects unsafe thumbnail on exact lookup and Story detail '+image_url,async()=>{
    const {app} = fake({enabled:true,rows:[{...row,image_url}]})
    const {item} = await (await app.request(direct)).json() as StoryItemResponse
    assert.equal(item.imageUrl,null)
    assert.equal(item.imageKind,null)
    assert.equal(item.sources[0].link,source.reference)
    const page = await (await app.request('/orchard')).json() as {story:{imageUrl:string|null},events:StoryItem[]}
    assert.equal(page.events[0].imageUrl,null)
    assert.equal(page.story.imageUrl,null)
    assert.ok(!JSON.stringify(page).includes(image_url))
  })
}

test('applies #678 to the original source even when tracking parameters hide its public link',async()=>{
  for (const domain of ['lookonchain.com','www.lookonchain.com','wire.example']) {
    const reference = 'https://'+domain+'/a?utm_source=test'
    const {app} = fake({enabled:true,rows:[{...row,origin:{...source,reference}}]})
    const result = await (await app.request(direct)).json() as StoryItemResponse
    assert.equal(result.item.sources[0].link,null)
    assert.ok(!JSON.stringify(result).includes(reference))
    assert.equal(result.item.imageUrl,domain==='wire.example' ? row.image_url : null)
  }
})

test('direct lookup rejects missing, withdrawn and unrelated targets without substituting a different page',async()=>{
  for (const options of [{entities:[]},{entities:[{...entity,slug:'different'}]},{rows:[]},
    {rows:[{...row,item_id:older}]},{rows:[{...row,entity_id:older}]}]) {
    const {app} = fake({enabled:true,...options})
    const response = await app.request(direct)
    assert.equal(response.status,404)
    assert.deepEqual(await response.json(),{error:'Story item not found'})
  }
  const {app,requests} = fake({enabled:true})
  for (const path of ['/bad.slug/items/'+itemId,'/orchard/items/bad','/legacy/bad']) {
    assert.equal((await app.request(path)).status,400)
  }
  assert.equal(requests.length,0)
})

test('legacy resolver is independent and requires a single proven mapping',async()=>{
  for (const enabled of [false,true]) {
    const {app,requests} = fake({enabled})
    assert.deepEqual(await (await app.request(legacy)).json(),{status:'mapped',storySlug:'orchard',itemId})
    assert.equal(requests.length,1)
    assert.equal(requests[0].searchParams.get('latest_id'),'eq.'+latestId)
    const old = fake({enabled,mapping:[{...mapping,item_id:null,story_slug:null}]})
    assert.deepEqual(await (await old.app.request(legacy)).json(),{status:'legacy-only'})
    for (const rows of [[],[{...mapping,latest_id:older}],[mapping,mapping],
      [{...mapping,story_slug:'bad.slug'}],[{...mapping,item_id:null}]]) {
      const missing = fake({enabled,mapping:rows})
      assert.deepEqual(await (await missing.app.request(legacy)).json(),{status:'unavailable'})
    }
  }
})

test('fail closed on a failed visibility check and keep network errors retryable',async()=>{
  const {app,requests} = fake({enabled:true,outage:true})
  for (const path of ['/orchard',direct,legacy]) {
    const result = await app.request(path)
    assert.equal(result.status,503)
    assert.doesNotMatch(await result.text(),/private-|"(?:status|item|events)"/)
  }
  assert.ok(!requests.some(u=>u.pathname.endsWith('/public_story_items')))
})

test('only one exact verified provider mapping supplies an instrument, never a matching symbol',()=>{
  const mapping = {assetId:primary.assetId,verified:true,schedule:'continuous',provider:'coingecko',
    instrumentId:'alpha-token',venue:'coingecko',market:'spot',currency:'USD',baseUnit:'ONE',kind:'crypto',apiKey:'private'}
  const hints = storyInstruments(JSON.stringify([mapping]))
  const links = storyAssets([related,primary],hints,now)
  assert.deepEqual(links.map(l=>l.instrument),[{provider:'coingecko',instrumentId:'alpha-token',
    market:'spot',currency:'USD',baseUnit:'ONE'},null])
  assert.equal(storyAssets([related],hints,now)[0].role,'secondary')
  assert.deepEqual(storyAssets([],hints),[])
  for (const registry of [[{...mapping,verified:false}],[{...mapping,venue:'other'}],
    [mapping,{...mapping,assetId:related.assetId}],[mapping,{...mapping,assetId:primary.assetId.toUpperCase()}]]) {
    assert.equal(storyAssets([primary],storyInstruments(JSON.stringify(registry)),now)[0].instrument,null)
  }
})
