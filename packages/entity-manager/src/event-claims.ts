import { analystHandoffSchema, type AnalystHandoff, type MarketHandoff } from '@myboon/contracts';
import type pg from 'pg';
import type { Decision, EntityRow } from './decide.js';
import { instrumentKey } from './market-evidence/providers.js';
import { HOUR } from './market-evidence/anchors.js';

// These are references to an action or a measurement, never tags, asset
// names or tickers. A publisher's ID lives in that publisher's namespace.
type Event = {
  kind:'move'|'action'; refs:string[]; start:number; close:number;
  instrument?:string; direction?:'up'|'down'; value?:number;
  publisher?:string; corrects?:string; cutoff?:number;
};
type Row = {
  item_id:string; signal_id:string|null; handoff_key:string|null; event:Event;
  correction:boolean;
};
type Match = {kind:'new'|'review'} | {kind:'linked'; row:Row; correction:boolean};

function market(h:MarketHandoff):Event {
  return {kind:'move',instrument:instrumentKey(h.instrument),start:h.start,close:h.close,
    direction:h.direction,value:h.changePct,cutoff:h.cutoff,
    refs:[h.observationId,h.windowId,...h.origin.references].map(id=>'market:'+id)};
}

function article(link:string|null) {
  try {
    const url=new URL(link!);
    if (url.protocol==='https:' && !url.username && !url.password && url.pathname!=='/')
      return {link:url.origin+url.pathname+url.search,origin:url.origin};
  } catch { /* No stable reference */ }
}

function news({signal:s}:AnalystHandoff):Event {
  const raw=s.raw_ids;
  const at=Date.parse(s.occurred_at ?? s.created_at);
  const url=article(s.link);
  // A landing page can be reused across unrelated actions. A quote URL
  // identifies an instrument, never one particular move.
  const refs=['signal:'+s.signal_id];
  const specific=(id:string|undefined)=>!!id && !/^https?:\/\//i.test(id);
  if (specific(s.source_id)) refs.push('source:'+JSON.stringify([s.source,s.source_id]));
  const quote=url?.link.match(/^https:\/\/app\.hyperliquid\.xyz\/trade\/([A-Za-z0-9][\w.:-]{0,119})$/);
  if (specific(raw.wire_id)) refs.push('wire:'+raw.wire_id);
  if (specific(raw.origin_id)) refs.push('origin:'+raw.origin_id);
  // A later cause can cite the original observation even when reported
  // outside the measurement interval. The article retains its own time.
  for (const id of [s.source_id,raw.origin_id,raw.market_observation_id,raw.market_window_id])
    if (id) refs.push('market:'+id);
  const base={refs,close:at,start:at-1,publisher:url && JSON.stringify([s.source,url.origin,raw.handle ?? raw.outlet]),
    corrects:raw.corrects};
  const text=s.text ?? '';
  const percent=/\d\s*%/.test(text);
  const price=/\b(price|perps?|perpetuals?|rally|selloff|plunges?|surges?)\b/i.test(text);
  const gain=/(?:^|[\s:(])\+\s*\d+(?:\.\d+)?\s*%|\b(rose|rise[sn]?|rising|rall(?:y|ies|ied)|surge[sd]?|jump(?:s|ed)?|gain(?:s|ed)?|climb(?:s|ed|ing)?|advance[sd]?|up)\b/i.test(text);
  const loss=/(?:^|[\s:(])[-−]\s*\d+(?:\.\d+)?\s*%|\b(fell|falls?|falling|slid|plunge[sd]?|drop(?:s|ped)?|slump(?:s|ed)?|decline[sd]?|down)\b/i.test(text);
  const value=s.numbers.change_pct;
  // A partial description can require review, never an automatic merge.
  // Scout news has no numbers. Its outlet/coingecko tags alone cannot
  // disambiguate a native spot price from a perpetual or wrapped asset.
  const priceReport=((price || quote) && (percent || gain || loss)) || (percent && (gain || loss));
  if (!priceReport && s.type!=='price_move' && !raw.market_instrument && !raw.market_observation_id &&
      !raw.market_window_id && !(raw.market_start && raw.market_close))
    return {...base,kind:'action'};
  const direction=value ? (value>0?'up':'down') : gain===loss?undefined:gain?'up':'down';
  const start=Date.parse(raw.market_start ?? '');
  const close=Date.parse(raw.market_close ?? '');
  const interval=start<close && close<=at;
  const venueKey=quote && instrumentKey({provider:'hyperliquid',venue:'hyperliquid',market:'perp',
    instrumentId:quote[1],currency:'USD'});
  // Accept only full instrument keys. A bare symbol is not evidence of
  // a different instrument and must not turn uncertainty into a new item.
  const key=raw.market_instrument;
  const complete=/^hyperliquid\|hyperliquid\|perp\|[\w.:-]+\|USD\|\|$/.test(key) ||
    /^coingecko\|coingecko\|spot\|[a-z0-9-]+\|[A-Z]{3,6}\|(?:[\w.:-]+\|[\w.:-]+|\|)$/.test(key);
  const instrument=venueKey ? (!key || key===venueKey ? venueKey : undefined) : complete ? key : undefined;
  return {...base,kind:'move',instrument,direction,value,
    ...(interval?{start,close}:{})};
}

function match(a:Event,rows:Row[],fromMarket:boolean):Match {
  const found=new Map<string,Row>();
  // Prefer an already verified measurement over the older article it
  // corrected when another evidence revision cites the same event.
  function remember(row:Row) {
    if (!found.get(row.item_id)?.handoff_key) found.set(row.item_id,row);
  }
  let uncertain=false;
  for (const row of rows) {
    const b=row.event;
    const shared=b.refs.some(id=>a.refs.includes(id) &&
      (!id.startsWith('market:') || !!row.handoff_key || fromMarket));
    const sameInstrument=a.instrument && a.instrument===b.instrument;
    const point=a.close-a.start===1 || b.close-b.start===1;
    const conflict=(a.instrument && b.instrument && !sameInstrument) ||
      (a.direction && b.direction && a.direction!==b.direction);
    if (a.corrects) {
      if (row.signal_id===a.corrects && a.publisher && a.publisher===b.publisher &&
          a.close>b.close && !conflict) remember(row);
      continue;
    }
    if (shared) {
      if (conflict) uncertain=true;
      else remember(row);
      continue;
    }
    if (a.kind!=='move' || b.kind!=='move') continue;
    if (conflict) {
      if (sameInstrument && (a.start===b.start || point) && a.close===b.close) uncertain=true;
      continue;
    }
    const overlaps=a.close>b.start && b.close>a.start;
    if (overlaps && sameInstrument && a.direction && a.direction===b.direction) remember(row);
    // A publication timestamp inside the investigation is not a precise
    // interval. Hold an unresolved match, never infer the missing window.
    else if ((fromMarket || row.handoff_key) && (overlaps ||
      a.close-a.start===1 && a.close>b.start && a.close<=(b.cutoff ?? 0) ||
      b.close-b.start===1 && b.close>a.start && b.close<=(a.cutoff ?? 0))) uncertain=true;
  }
  if (found.size>1 || uncertain || (found.size===0 && a.corrects)) return {kind:'review'};
  const row=found.values().next().value;
  if (!row) return {kind:'new'};
  // Only the exact approved original interval can correct a reported
  // measurement. Extension windows merely add evidence to the chain.
  const b=row.event;
  const correction=!!a.corrects || (fromMarket && !!row.signal_id && a.instrument===b.instrument &&
    a.start===b.start && a.close===b.close && b.value!==undefined && a.value!==b.value);
  if (correction && rows.some(x=>x.item_id===row.item_id && x.correction)) return {kind:'review'};
  return {kind:'linked',row,correction};
}

type DB=pg.PoolClient;
export async function guard(db:DB,entity:EntityRow) {
  const {rows:[locked]}=await db.query(`select pg_advisory_xact_lock(hashtext('atlas.entity:' || $1)),
    has_table_privilege(to_regclass('atlas.item_event_claims'),'insert') as installed`,[entity.slug]);
  if (!locked?.installed) return false; // #571 still works before migration and on rollback.
  const active=await db.query("select 1 from atlas.entities where id=$1 and slug=$2 and status='active'",[entity.id,entity.slug]);
  if (!active.rowCount) throw Error('Entity changed during review');
  return true;
}

export async function compare(db:DB,id:string,h:MarketHandoff|AnalystHandoff) {
  const fromMarket='kind' in h;
  const event=fromMarket?market(h):news(h);
  const {rows}=await db.query<Row>(`select c.item_id,c.event,c.signal_id,c.handoff_key,c.correction
    from atlas.item_event_claims c join atlas.entity_items i on i.id=c.item_id and i.main_entity_id=c.entity_id
    where c.entity_id=$1 and i.status='active' and i.merged_into_id is null
      and (c.event->'refs' ?| $2::text[] or c.signal_id=$3 or
           ($4='move' and c.event->>'kind'='move' and (c.event->>'start')::bigint<$5 and coalesce(c.event->>'cutoff',c.event->>'close')::bigint>$6))
    order by c.correction,c.is_origin,c.item_id`,
    [id,event.refs,event.corrects,event.kind,event.cutoff ?? event.close,event.start]);
  // A story committed before the migration or by an older news worker
  // has no claim yet. Use its actual #571 handoff, never its display title.
  if (fromMarket) {
    const old=await db.query<{item_id:string;signal_id:string;handoff:unknown}>(`
      select i.id item_id,i.signal_id,d.handoff from atlas.entity_items i
      join atlas.decisions d on d.signal_id=i.signal_id and d.em_status='story'
      where i.main_entity_id=$1 and i.status='active' and i.merged_into_id is null
        and not exists(select 1 from atlas.item_event_claims c where c.item_id=i.id and c.is_origin)
        and (i.occurred_at between $2 and $3
          or (i.occurred_at>$3 and d.handoff#>'{signal,raw_ids}' ?& array['market_start','market_close'])
          or d.handoff#>>'{signal,source_id}'=any($4::text[])
          or d.handoff#>>'{signal,raw_ids,origin_id}'=any($4::text[])
          or d.handoff#>>'{signal,raw_ids,market_observation_id}'=any($4::text[])
          or d.handoff#>>'{signal,raw_ids,market_window_id}'=any($4::text[]))`,
      [id,new Date(h.start),new Date(h.cutoff),[h.observationId,h.windowId,...h.origin.references]]);
    for (const row of old.rows) {
      const parsed=analystHandoffSchema.safeParse(row.handoff);
      if (parsed.success && parsed.data.signal_id===row.signal_id)
        rows.push({...row,event:news(parsed.data),handoff_key:null,correction:false});
    }
  }
  return {event,match:match(event,rows,fromMarket)};
}

export async function claimEvent(db:DB,entityId:string,itemId:string,h:MarketHandoff|AnalystHandoff,
    event:Event,origin:boolean,correction=false) {
  const {rows:[record]}=await db.query(`insert into atlas.item_event_claims
    (item_id,entity_id,signal_id,handoff_key,event,story_revision,is_origin,correction)
    select id,main_entity_id,$3,$4,$5,story_revision+case when $7 then 1 else 0 end,$6,$7
    from atlas.entity_items where id=$1 and main_entity_id=$2 and status='active' and merged_into_id is null
    returning story_revision`,[itemId,entityId,'kind' in h?null:h.signal_id,'kind' in h?h.key:null,event,origin,correction]);
  if (!record) throw Error('Event changed during review');
  if (!('kind' in h)) {
    await db.query(`insert into atlas.item_signals(item_id,signal_id,role) values($1,$2,'origin') on conflict do nothing`,
      [itemId,h.signal_id]);
    return;
  }
  const m=h.instrument;
  const measurement={instrument:m.instrumentId+' '+m.market,metric:'change',value:h.changePct,unit:'%',
    period:(h.close-h.start)/HOUR+'h',from:h.start,through:h.close};
  await db.query(`insert into atlas.market_item_evidence
    (item_id,entity_id,handoff_key,is_origin,correction,story_revision,source_id,provider,reference,
     observed_ms,published_ms,available_ms,measurement)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12)`,
    [itemId,entityId,h.key,origin,correction,record.story_revision,'market:'+h.receiptId,
      h.origin.provider,h.origin.references[0]+' to '+h.origin.references.at(-1),h.close,h.availableAt,measurement]);
}

export async function correct(db:DB,itemId:string,source:string,d:Extract<Decision,{decision:'story'}>) {
  await db.query('select atlas.correct_market_story($1,$2,$3,$4,$5)',[itemId,source,d.title,d.summary,d.readerReason]);
}
