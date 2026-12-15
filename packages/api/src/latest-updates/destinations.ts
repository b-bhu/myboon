import { reviewedLinks, resolveReviewedLinks, type ReviewedReaders } from './reviewed-links.js'
import { Hono } from 'hono'
import { createSupabaseRest } from '@myboon/shared/supabase-rest'
import { coinIdentity, editorialIdentities, eligibleActionKinds, reviewedPhoenixSymbol, type TimelineAsset } from '@myboon/shared/latest-updates'
import type { MarketAction } from '@myboon/shared/market-data'
import { fetchJupiterTokenBatch } from '../tokens/jupiter-tokens.js'
import type { AssetLink } from '../stories/spot.js'
import { loadTimelineUpdate } from './timeline.js'

type Reader = <T>(table:string,params:URLSearchParams)=>Promise<T[]>
interface Options {
  supabaseUrl:string
  serviceRoleKey:string
  phoenix:(symbol:string)=>Promise<boolean>
  active:(mint:string)=>Promise<boolean>
  activityEvent?:(mint:string)=>string|undefined
  jupiter?:(mint:string)=>Promise<boolean>
  read?:Reader
  reviewed?:string
  venueReaders?:ReviewedReaders
}
type Related = {kind:'story'|'calendar',id:string,date?:string} | {kind:'activity',id:string,activityEventId?:string}
const slug = /^[a-z0-9][a-z0-9-]{0,95}$/
// Keep in sync with /stories/:storySlug.
const storySlug = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/
const groups = ['story', 'calendar', 'activity', 'jupiter', 'phoenix', 'pool', 'prediction'] as const
type Group = typeof groups[number]

function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
}

export function createDestinations(options:Options) {
  const routes = new Hono()
  const links = reviewedLinks(options.reviewed ?? process.env.FEED_REVIEWED_DESTINATIONS_JSON)
  const rest = createSupabaseRest({supabaseUrl:options.supabaseUrl, serviceRoleKey:options.serviceRoleKey,timeoutMs:10000})
  const read:Reader = options.read ?? ((table,q)=>rest.readRows(table,q,'atlas'))
  const jupiter = options.jupiter ?? (async mint => {
    const matches = await fetchJupiterTokenBatch([mint])
    return matches.length === 1 && matches[0]?.mint === mint && matches[0].verified
  })
  routes.get('/feed/destinations',async c=>{
    c.header('Cache-Control','no-store')
    if (['subjectType','subjectId','assetId','retry'].some(key => (c.req.queries(key)?.length ?? 0) > 1)) {
      return c.json({error:'Invalid subject'},400)
    }
    const {subjectType,subjectId,assetId,retry} = c.req.query()
    const requested = retry?.split(',')
    if (requested && (new Set(requested).size !== requested.length ||
        requested.some(key => !groups.some(group => key === group)))) {
      return c.json({error:'Invalid subject'},400)
    }
    // A retry narrows independent reads only. Always revalidate public status and attachment ownership.
    const wants = (group: Group) => !requested || requested.includes(group)
    const story = subjectType==='story'
    const storyAsset = story && assetId ? coinIdentity(assetId) : undefined
    if ((!story && subjectType!=='update') || !subjectId || !(story ? storySlug : slug).test(subjectId) ||
        (assetId!==undefined && (story ? !storyAsset : !slug.test(assetId)))) return c.json({error:'Invalid subject'},400)
    const missing = ()=>c.json({error:'Subject unavailable'},404)
    try {
      const post = story ? null : await loadTimelineUpdate(read,subjectId)
      const entitySlug = story ? subjectId : post?.entitySlug
      if (!entitySlug || (!story && !slug.test(entitySlug))) return missing()
      let selected: TimelineAsset | undefined = post?.assets?.find(asset => asset.assetKey === assetId)
      if (!story && assetId && !selected) return missing()
      const [entity] = await read<{id:string}>('entities',new URLSearchParams({
        select:'id',slug:'eq.'+entitySlug,status:'eq.active',limit:'1',
      }))
      if (!entity) return missing()
      const related:Related[] = []
      const actions:MarketAction[] = []
      const failed: Group[] = []
      let attempted = 0
      async function check<T>(group: Group, load: () => Promise<T>) {
        if (!wants(group)) return
        attempted++
        try { return await load() }
        catch { failed.push(group) }
      }
      const publicStory = async () => (await read<{main_entity_id:string}>('public_story_items',new URLSearchParams({
        select:'main_entity_id',main_entity_id:'eq.'+entity.id,limit:'1',
      }))).some(item => item.main_entity_id === entity.id)
      const visible = story ? await publicStory() : await check('story', publicStory)
      if (story) {
        if (!visible) return missing()
        if (storyAsset) {
          const attachments = await read<AssetLink>('entity_assets',new URLSearchParams({
            select:'entity_id,rank,asset_key',entity_id:'eq.'+entity.id,order:'rank.asc',limit:'3',
          }))
          const owned = attachments.filter(row => row.entity_id === entity.id && [1,2,3].includes(row.rank))
          const [match, duplicate] = owned.filter(row => row.asset_key === storyAsset.assetKey)
          if (!match || duplicate || owned.some(row => row !== match && row.rank === match.rank)) return missing()
          // A Story may attach any exact coin key. Only reviewed keys have venue capabilities.
          selected = {...storyAsset,chart:null,actions:eligibleActionKinds(storyAsset.assetKey)}
        }
      } else if (visible) related.push({kind:'story',id:entitySlug})
      if (post) {
        const releases = await check('calendar', () => read<{release_date:string,source_event_id:string}>('event_releases',new URLSearchParams({
          select:'release_date,source_event_id',entity_id:'eq.'+entity.id,update_id:'eq.'+post.id,limit:'2',
        })))
        const item = releases?.length === 1 ? releases[0] : undefined
        if (item && /^backpack:(economic|earnings):[a-f0-9]{24}$/.test(item.source_event_id) && validDate(item.release_date)) {
          related.push({kind:'calendar',id:item.source_event_id,date:item.release_date})
        }
      }
      const identity = selected && editorialIdentities.find(id => id.assetKey === selected.assetKey)
      if (selected && identity && identity.mint === selected.mint && identity.symbol === selected.symbol) {
        const asset = selected
        const { mint } = identity
        const symbol = reviewedPhoenixSymbol(asset.assetKey)
        const approved = eligibleActionKinds(asset.assetKey).filter(kind => asset.actions.includes(kind))
        const [spot, perps, activity] = await Promise.all([
          mint && approved.some(k => k === 'swap' || k === 'spot') && check('jupiter', () => jupiter(mint)),
          symbol && approved.includes('perps') && check('phoenix', () => options.phoenix(symbol)),
          mint && check('activity', async (): Promise<Related | undefined> => {
            const activityEventId = options.activityEvent?.(mint)
            if (activityEventId) return { kind:'activity', id:mint, activityEventId }
            if (await options.active(mint)) return { kind:'activity', id:mint }
          }),
        ])
        if (spot && mint) {
          if (approved.includes('swap')) actions.push({kind:'swap',label:'Swap '+identity.symbol+' on Jupiter',mint})
          if (approved.includes('spot')) actions.push({kind:'spot',label:'Trade '+identity.symbol+' spot',mint})
        }
        if (perps && symbol) actions.push({kind:'perps',label:symbol+' perpetual on Phoenix',symbol:symbol+'-PERP'})
        if (activity) related.push(activity)
      }
      const extras = await resolveReviewedLinks(links.filter(link => wants(link.kind)), {
        subjectType: story ? 'story' : 'update', subjectId,
      }, selected, options.venueReaders)
      actions.push(...extras.actions)
      failed.push(...extras.failed)
      attempted += extras.attempted
      if (attempted && failed.length === attempted) return c.json({error:'Destinations unavailable',failed},503)
      return c.json({actions,related,entitySlug:visible ? entitySlug : null,partial:failed.length > 0,failed,asOf:new Date().toISOString()})
    } catch {return c.json({error:'Destinations unavailable'},503)}
  })
  return routes
}
