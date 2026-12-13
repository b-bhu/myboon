import { Hono } from 'hono'
import { createSupabaseRest } from '@myboon/shared/supabase-rest'
import type { TimelineUpdate } from '@myboon/shared/latest-updates'
import { loadTimelineUpdate } from '../latest-updates/timeline.js'
import { readActivity } from '../latest-updates/activity.js'
import type { CoingeckoClient } from './client.js'
import { HOUR, MarketError, readHistory, readSnapshots, type Window } from './market-reads.js'

type Query = Record<string,string>
type Loader = (id:string)=>Promise<TimelineUpdate|null>
function validKeys(q:Query, keys:string[]) {
  if (Object.keys(q).some(k=>!keys.includes(k))) throw new MarketError(400)
}
function directWindow(q:Query):Window {
  validKeys(q,['interval','currency','instrument','from','to'])
  const {interval,currency,instrument,from,to} = q
  const utc = /^\d{4}-\d\d-\d\dT\d\d:00:00(?:\.000)?Z$/
  if (!instrument || (interval !== '1h' && interval !== '1d') || (currency !== 'USD' && currency !== 'quote')
    || !utc.test(from) || !utc.test(to)) throw new MarketError(400)
  return {instrument,interval,currency,from:Date.parse(from),to:Date.parse(to)}
}
async function updateWindow(load:Loader,id:string,key:string,view:string,now:number):Promise<Window> {
  if (!id || !key || (view !== 'at' && view !== 'since')) throw new MarketError(400)
  const update = await load(id)
  const asset = update?.assets?.find(a=>a.assetKey===key)
  if (!asset?.chart || !asset.instrumentId || !update) throw new MarketError(404)
  const publishedAt = Date.parse(update.publishedAt)
  if (!Number.isFinite(publishedAt) || publishedAt>now) throw new MarketError(404)
  const since = view === 'since'
  const from = since ? Math.floor(publishedAt/HOUR)*HOUR : Date.parse(asset.chart.from)
  const to = since ? Math.floor(now/HOUR)*HOUR : Date.parse(asset.chart.to)
  if (to<=from || (!since && to>publishedAt) || (since && to-from>743*HOUR)) throw new MarketError(404)
  return {instrument:asset.instrumentId,from,to,since,publishedAt,interval:'1h',currency:'USD'}
}

export function createMarketReadRoutes(options:{
  client:CoingeckoClient; supabaseUrl:string; serviceRoleKey:string; loadUpdate?:Loader; now?:()=>number
}) {
  const {client,now=Date.now} = options
  const rest = createSupabaseRest({supabaseUrl:options.supabaseUrl,serviceRoleKey:options.serviceRoleKey,timeoutMs:10000})
  const load = options.loadUpdate ?? ((id:string)=>loadTimelineUpdate((table,q)=>rest.readRows(table,q,'atlas'),id))
  const app = new Hono()
  app.get('/market/snapshots',async c=>{
    try {
      validKeys(c.req.query(),['assets'])
      const keys = (c.req.query('assets') ?? '').split(',')
      return c.json(await readSnapshots(client,keys,now()))
    } catch(e) {
      const err = e instanceof MarketError ? e : new MarketError(503)
      return c.json({error:err.message},err.status)
    }
  })
  app.get('/market/history',async c=>{
    try {
      const q = c.req.query()
      const at = now()
      const replay = 'updateId' in q
      if (replay) validKeys(q,['updateId','assetKey','view'])
      const window = replay ? await updateWindow(load,q.updateId,q.assetKey,q.view,at) : directWindow(q)
      const result = await readHistory(client,window,at)
      if (replay && result.coverage !== 'complete') throw new MarketError(404)
      return c.json(result)
    } catch(e) {
      const err = e instanceof MarketError ? e : new MarketError(503)
      return c.json({error:err.message},err.status)
    }
  })
  app.get('/latest-updates/:id/activity',async c=>{
    try {
      const q = c.req.query()
      validKeys(q,['assetId','view'])
      const at = now()
      const window = await updateWindow(load,c.req.param('id'),q.assetId,q.view,at)
      const history = await readHistory(client,window,at)
      if (history.coverage !== 'complete') throw new MarketError(404)
      return c.json(await readActivity(client,history,window.since ? window.publishedAt : undefined))
    } catch(e) {
      const status = e instanceof MarketError ? e.status : 503
      return c.json({error:status===400 ? 'Invalid activity window' : status===404 ? 'Update asset not found' : 'Activity unavailable'},status)
    }
  })
  return app
}
