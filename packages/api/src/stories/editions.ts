import type { StoryAssetLink, StoryItem, StoryLatestDestination } from '@myboon/shared/stories'
import type { createSupabaseRest } from '@myboon/shared/supabase-rest'
import { z } from 'zod'
import { pickImageUrl } from '../latest-updates/routes.js'
import { SAFE_STORY_SLUG_RE } from './slug.js'
import { storyAssets, storyInstruments } from './edition-assets.js'
import { publicLink, storySupport } from './edition-sources.js'

type Rest = ReturnType<typeof createSupabaseRest>
const table = 'story_item_reports'
const keys = 'entity_id,item_id,revision,occurred_at'
const header = keys + ',original_title,original_text,image_url,origin'
const detail = header + ',history_origins,report,item_assets'
const select = detail + ',current_assets'
const row = z.object({
  entity_id:z.uuid(), item_id:z.uuid(), revision:z.string().regex(/^[1-9]\d*$/),
  occurred_at:z.iso.datetime({offset:true}), original_title:z.string().trim(),
  original_text:z.string().trim(), image_url:z.unknown().optional(), origin:z.unknown(), history_origins:z.unknown(),
  report:z.unknown(), current_assets:z.unknown(), item_assets:z.unknown(),
})

const key = row.pick({entity_id:true,item_id:true,revision:true,occurred_at:true})
type Key = z.infer<typeof key>

class PageError extends Error {}

// Never log raw provider messages, query strings, item IDs or report content.
function logStoryFailure(stage: string, error: unknown) {
  const reason = error instanceof PageError ? error.message :
    error instanceof Error && ['TimeoutError','AbortError'].includes(error.name) ? 'timeout' :
    error instanceof z.ZodError ? 'invalid-data' : 'read-failed'
  console.warn('[stories] detail unavailable', {stage,reason})
}

export async function storyStage<T>(name: 'entity'|'keys'|'newest'|'items', work: () => Promise<T>) {
  try { return await work() }
  catch (error) {
    logStoryFailure(name,error)
    throw error
  }
}

function query(entityId: string, fields = select) {
  return new URLSearchParams({select:fields,entity_id:'eq.'+entityId,occurred_at:'not.is.null'})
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
    // Sort only public keys. Selecting asset/report columns before LIMIT makes
    // the security-barrier view build them for the entity's entire history.
    const slice = (size: number, start: number) => {
      const params = query(entityId,keys)
      params.set('order','occurred_at.desc,item_id.desc')
      params.set('limit',String(size))
      params.set('offset',String(start))
      return params
    }
    // Count on the first slice, even when fetching older reports. This keeps
    // the newest header and total together and avoids a separate count call.
    const {rows,total,newest} = await storyStage('keys',async()=>{
      const [head,older] = await Promise.all([
        rest.readPage<unknown>(table,slice(offset ? 1 : limit,0),'atlas'),
        offset ? rest.readRows<unknown>(table,slice(limit,offset),'atlas') : null,
      ])
      const {total} = head
      const rows = (older ?? head.rows).map(value => key.parse(value))
      if (rows.length !== Math.min(limit,Math.max(0,total-offset)) ||
          head.rows.length !== Math.min(offset ? 1 : limit,total)) throw new PageError('incomplete')
      const newest = offset && total ? key.parse(head.rows[0]) : rows[0]
      if ((total && newest?.entity_id !== entityId) || rows.some(r => r.entity_id !== entityId) ||
          new Set(rows.map(r => r.item_id)).size !== rows.length) throw new PageError('invalid-keys')
      return {rows,total,newest}
    })
    if (!total) return null

    // A withdrawal or edit between reads must never substitute another revision.
    // Restore the database order without rounding timestamps to milliseconds.
    const hydrate = async (wanted: Key[], fields: string) => {
      if (!wanted.length) return []
      const params = query(entityId,fields)
      params.set('item_id',wanted.length === 1 ? 'eq.'+wanted[0].item_id : 'in.('+wanted.map(r => r.item_id).join(',')+')')
      params.set('limit',String(wanted.length+1))
      const data = await rest.readRows<Record<string,unknown>>(table,params,'atlas')
      const byId = new Map(data.map(value => [value.item_id,value]))
      if (data.length !== wanted.length || byId.size !== wanted.length) throw new PageError('incomplete')
      return wanted.map(expected => {
        const value = byId.get(expected.item_id)
        if (!value || value.entity_id !== entityId) throw new PageError('invalid-identity')
        if (value.revision !== expected.revision || value.occurred_at !== expected.occurred_at) {
          throw new PageError('revision-changed')
        }
        return read({history_origins:[],report:null,item_assets:[],current_assets:[],...value},entityId)
      })
    }
    // Current assets belong to the entity. Later pages only need the newest
    // headline and image for the Story header, never its report a second time.
    const [[latest],restOfPage] = await Promise.all([
      storyStage('newest',()=>hydrate([newest],offset ? header+',current_assets' : select)),
      storyStage('items',()=>hydrate(offset ? rows : rows.slice(1),detail)),
    ])
    const events = (offset ? restOfPage : [latest,...restOfPage]).map(entry => entry.item)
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
