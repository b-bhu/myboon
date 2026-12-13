import { reviewedLinks, resolveReviewedLinks, type ReviewedReaders } from './reviewed-links.js'
import { Hono } from 'hono'
import { createSupabaseRest } from '@myboon/shared/supabase-rest'
import { editorialIdentities, type TimelineAsset } from '@myboon/shared/latest-updates'
import type { MarketAction } from '@myboon/shared/market-data'
import { fetchJupiterTokenBatch } from '../tokens/jupiter-tokens.js'
import { loadTimelineUpdate } from './timeline.js'

type Reader = <T>(table:string,params:URLSearchParams)=>Promise<T[]>
interface Options {
  supabaseUrl:string
  serviceRoleKey:string
  phoenix:(symbol:string)=>Promise<boolean>
  active:(mint:string)=>Promise<boolean>
  jupiter?:(mint:string)=>Promise<boolean>
  read?:Reader
  reviewed?:string
  venueReaders?:ReviewedReaders
}
type Related = {kind:'story'|'calendar'|'activity',id:string,date?:string}
const slug = /^[a-z0-9][a-z0-9-]{0,95}$/
const reviewedPhoenix = new Map([['bitcoin','BTC'],['ethereum','ETH'],['solana','SOL']])

export function createDestinations(options:Options) {
  const routes = new Hono()
  const links = reviewedLinks(options.reviewed ?? process.env.FEED_REVIEWED_DESTINATIONS_JSON)
  const rest = createSupabaseRest({supabaseUrl:options.supabaseUrl, serviceRoleKey:options.serviceRoleKey,timeoutMs:10000})
  const read:Reader = options.read ?? ((table,q)=>rest.readRows(table,q,'atlas'))
  const jupiter = options.jupiter ?? (async mint=>(await fetchJupiterTokenBatch([mint])).some(t=>t.mint===mint && t.verified))
  routes.get('/feed/destinations',async c=>{
    c.header('Cache-Control','no-store')
    const {subjectType,subjectId,assetId} = c.req.query()
    const story = subjectType==='story'
    if ((!story && subjectType!=='update') || !subjectId || !slug.test(subjectId) ||
        (assetId!==undefined && !slug.test(assetId))) return c.json({error:'Invalid subject'},400)
    const missing = ()=>c.json({error:'Subject unavailable'},404)
    try {
      const post = story ? null : await loadTimelineUpdate(read,subjectId)
      const entitySlug = story ? subjectId : post?.entitySlug
      if (!entitySlug || !slug.test(entitySlug)) return missing()
      const assets:TimelineAsset[] = post?.assets ?? []
      if (!story && assetId && !assets.some(a=>a.assetKey===assetId)) return missing()
      const [entity] = await read<{id:string}>('entities',new URLSearchParams({
        select:'id',slug:'eq.'+entitySlug,status:'eq.active',limit:'1',
      }))
      if (!entity) return missing()
      const related:Related[] = []
      const actions:MarketAction[] = []
      let partial=false
      const visible=await read('public_story_items',new URLSearchParams({
        select:'main_entity_id',main_entity_id:'eq.'+entity.id,limit:'1',
      })).catch(e=>{if(story) throw e; partial=true; return []})
      if (story) {
        if (!visible.length) return missing()
        const keys=await read<{asset_key:string}>('entity_assets',new URLSearchParams({
          select:'asset_key',entity_id:'eq.'+entity.id,order:'rank.asc',limit:'3',
        }))
        if (assetId && !keys.some(k=>k.asset_key===assetId)) return missing()
        for (const key of keys) {
          const identity = editorialIdentities.find(a=>a.assetKey===key.asset_key)
          if (identity) assets.push({...identity,chart:null,actions:['swap','spot','perps']})
        }
      } else if (visible.length) related.push({kind:'story',id:entitySlug})
      if (post) {
        const releases=await read<{release_date:string,source_event_id:string}>('event_releases',new URLSearchParams({
          select:'release_date,source_event_id',entity_id:'eq.'+entity.id,update_id:'eq.'+post.id,limit:'1',
        })).catch(()=>{partial=true;return []})
        for(const item of releases) if (/^backpack:(economic|earnings):[a-f0-9]{24}$/.test(item.source_event_id)) {
          related.push({kind:'calendar',id:item.source_event_id,date:item.release_date})
        }
      }
      const available=async (p:Promise<boolean>)=>p.catch(()=>{partial=true;return false})
      for(const a of assets.filter(a=>assetId ? a.assetKey===assetId : story)) {
        const symbol = reviewedPhoenix.get(a.assetKey)
        const mint = editorialIdentities.find(id=>id.assetKey===a.assetKey)?.mint
        const [spot,perps,activity]=await Promise.all([
          mint && a.mint===mint && a.actions.some(k=>k==='swap'||k==='spot') && available(jupiter(mint)),
          symbol && a.actions.includes('perps') && available(options.phoenix(symbol)),
          mint && a.mint===mint && available(options.active(mint)),
        ])
        if (spot && mint) {
          if (a.actions.includes('swap')) actions.push({kind:'swap',label:'Swap '+a.symbol+' on Jupiter',mint})
          if (a.actions.includes('spot')) actions.push({kind:'spot',label:'Trade '+a.symbol+' spot',mint})
        }
        if (perps && symbol) actions.push({kind:'perps',label:symbol+' perpetual on Phoenix',symbol:symbol+'-PERP'})
        if (activity && mint) related.push({kind:'activity',id:mint})
      }
      const extras = await resolveReviewedLinks(links, {
        subjectType: story ? 'story' : 'update', subjectId,
      }, assets.find(a => a.assetKey === assetId), options.venueReaders)
      actions.push(...extras.actions)
      partial ||= extras.partial
      return c.json({actions,related,entitySlug:visible.length ? entitySlug : null,partial,asOf:new Date().toISOString()})
    } catch {return c.json({error:'Destinations unavailable'},503)}
  })
  return routes
}
