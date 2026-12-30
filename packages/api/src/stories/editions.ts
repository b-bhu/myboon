import type { StoryAssetLink, StoryItem, StoryLatestDestination } from '@myboon/shared/stories'
import type { createSupabaseRest } from '@myboon/shared/supabase-rest'
import { z } from 'zod'
import { pickImageUrl } from '../latest-updates/routes.js'
import { SAFE_STORY_SLUG_RE } from './slug.js'
import { storyAssets, storyInstruments } from './edition-assets.js'
import { publicLink, storySupport } from './edition-sources.js'

type Rest = ReturnType<typeof createSupabaseRest>
const table = 'story_item_reports'
const select = 'entity_id,item_id,revision,occurred_at,original_title,original_text,image_url,origin,history_origins,report,current_assets,item_assets'
const row = z.object({
  entity_id:z.uuid(), item_id:z.uuid(), revision:z.string().regex(/^[1-9]\d*$/),
  occurred_at:z.iso.datetime({offset:true}), original_title:z.string().trim(),
  original_text:z.string().trim(), image_url:z.unknown().optional(), origin:z.unknown(), history_origins:z.unknown(),
  report:z.unknown(), current_assets:z.unknown(), item_assets:z.unknown(),
})

function query(entityId: string) {
  return new URLSearchParams({select,entity_id:'eq.'+entityId,occurred_at:'not.is.null'})
}

export function editionReader(rest: Rest, now: number) {
  const registry = storyInstruments(process.env.ENTITY_MANAGER_VERIFIED_INSTRUMENTS)
  function read(raw: unknown, entityId: string): {item:StoryItem; currentAssets:StoryAssetLink[]} {
    const data = row.parse(raw)
    if (data.entity_id !== entityId) throw new Error('Unexpected story entity')
    const item = {
      id:data.item_id,itemId:data.item_id,revision:data.revision,eventAt:data.occurred_at,
      // PostgreSQL and JavaScript trim different Unicode whitespace.
      text:data.original_text || data.original_title || 'This update has no text.',
      originalTitle:data.original_title || data.original_text || 'Update',
    }
    const support = storySupport(entityId,item,data,now)
    // #678 checks the publisher's domain even when its link cannot be shown.
    const origin = data.origin
    const sourceLink = origin && typeof origin === 'object' && 'reference' in origin &&
      typeof origin.reference === 'string' ? origin.reference : null
    const imageUrl = pickImageUrl([{itemId:item.id,occurredAt:item.eventAt,
      imageUrl:publicLink(data.image_url),sourceLink}])
    return {
      item:{...item,...support,imageUrl,imageKind:imageUrl ? 'content' : null,imageAttribution:null,
        itemAssets:storyAssets(data.item_assets,registry)},
      currentAssets:storyAssets(data.current_assets,registry,now),
    }
  }
  async function exact(entityId: string, itemId: string) {
    const params = query(entityId)
    params.set('item_id','eq.'+itemId)
    params.set('limit','2')
    const rows = await rest.readRows<{item_id:string;entity_id:string}>(table,params,'atlas')
    if (!rows.length) return null
    if (rows.length !== 1) throw new Error('Ambiguous story item')
    if (rows[0].entity_id !== entityId || rows[0].item_id !== itemId) return null
    return read(rows[0],entityId)
  }
  async function page(entityId: string, limit: number, offset: number) {
    const slice = (size: number, start: number) => {
      const params = query(entityId)
      params.set('order','occurred_at.desc,item_id.desc')
      params.set('limit',String(size))
      params.set('offset',String(start))
      return rest.readRows<unknown>(table,params,'atlas')
    }
    const count = query(entityId)
    count.set('select','item_id')
    const [rows,total] = await Promise.all([slice(limit,offset),rest.readCount(table,count,'atlas')])
    if (rows.length !== Math.min(limit,Math.max(0,total-offset))) throw new Error('Incomplete story page')
    const entries = rows.map(value => read(value,entityId))
    const events = entries.map(entry => entry.item)
    if (new Set(events.map(e => e.id)).size !== events.length) throw new Error('Ambiguous story items')
    if (!total) return null
    const latest = offset ? read((await slice(1,0))[0],entityId) : entries[0]
    return {events,total,latest:latest.item,currentAssets:latest.currentAssets}
  }
  return {exact,page}
}

export async function latestDestination(rest: Rest, latestId: string): Promise<StoryLatestDestination> {
  const rows = await rest.readRows<{latest_id:unknown;story_slug:unknown;item_id:unknown}>(
    'story_latest_destinations',new URLSearchParams({
      select:'latest_id,story_slug,item_id',latest_id:'eq.'+latestId,limit:'2',
    }),'atlas')
  if (rows.length !== 1 || rows[0].latest_id !== latestId) return {status:'unavailable'}
  const {story_slug:storySlug,item_id:itemId} = rows[0]
  if (storySlug === null && itemId === null) return {status:'legacy-only'}
  if (typeof storySlug !== 'string' || !SAFE_STORY_SLUG_RE.test(storySlug) ||
    typeof itemId !== 'string' || !z.uuid().safeParse(itemId).success) return {status:'unavailable'}
  return {status:'mapped',storySlug,itemId}
}
