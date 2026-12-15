import { z } from 'zod'

const text=z.string().trim().min(1)
const utc=z.string().datetime({offset:true})
const base=z.object({provider:text,attribution:text,scope:text,asOf:utc,updatedAt:utc})
const sentiment=z.object({observedAt:utc,classification:text.optional(),value:z.number().finite().min(0).max(100),scale:z.literal('0–100')})
const flow=z.object({
  assetId:text,tradingDate:z.string().date(),currency:z.literal('USD'),netFlow:z.number().finite().nullable(),
  revision:z.number().int().nonnegative(),status:z.enum(['preliminary','final','closed','missing']),
}).refine(row=>['closed','missing'].includes(row.status)===(row.netFlow===null))

// Each approved adapter must supply
// its own trading calendar, observation schedule and freshness threshold.
export type IndicatorSource={read:()=>Promise<unknown>;maxAgeMs:number;intervalMs?:number}
export async function indicator(kind:'sentiment'|'us-etf-flows',source:IndicatorSource,atTime?:number){
  const raw=await source.read()
  const now=atTime ?? Date.now()
  const data=base.parse(raw)
  const at=Date.parse(data.asOf)
  if(at>now||Date.parse(data.updatedAt)>now||!(source.maxAgeMs>0)) throw new Error('Invalid indicator time')
  const stale=now-at>source.maxAgeMs
  if(kind==='sentiment'){
    const {items}=z.object({items:z.array(sentiment).min(1)}).parse(raw)
    items.sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt))
    const [current,prior]=items
    if(Date.parse(current.observedAt)>at) throw new Error('Future observation')
    const comparable=prior && source.intervalMs && Date.parse(current.observedAt)-Date.parse(prior.observedAt)===source.intervalMs
    return {...data,stale,items:[{...current,...(comparable?{priorChange:current.value-prior.value}:{})}]}
  }
  const {items}=z.object({items:z.array(flow)}).parse(raw)
  const latest=new Map<string,z.infer<typeof flow>>()
  for(const row of items){
    if(row.tradingDate>new Date(at).toISOString().slice(0,10)) throw new Error('Future trading day')
    const key=row.tradingDate+':'+row.assetId
    const previous=latest.get(key)
    if(!previous || previous.revision<row.revision ||
      (previous.revision===row.revision && previous.status==='preliminary' && row.status==='final')) latest.set(key,row)
  }
  return {...data,stale,items:[...latest.values()].sort((a,b)=>b.tradingDate.localeCompare(a.tradingDate))}
}
