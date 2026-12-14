import { editorialCandidates } from '@myboon/shared/latest-updates';
import type pg from 'pg';
import { availableRanks, chooseAssets, type AssetPick, type Subject } from './assets.js';
import type { Llm } from './clients.js';

export async function replaceAssets(pool: pg.Pool, id: string, revision: string | null, picks: AssetPick[], previous?: string | null) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const current = await db.query("select assets_revision from atlas.entities where id=$1 and status='active' for update", [id]);
    if (!current.rows.length || (previous !== undefined && current.rows[0].assets_revision !== previous)) throw new Error('Asset conflict');
    const pins = await db.query('select rank,asset_key from atlas.entity_assets where entity_id=$1 and pinned', [id]);
    const rows = availableRanks(picks,pins.rows);
    await db.query('delete from atlas.entity_assets where entity_id=$1 and not pinned', [id]);
    for (const a of rows) await db.query(
      'insert into atlas.entity_assets(entity_id,asset_key,rank,reason,set_by,pinned) values ($1,$2,$3,$4,$5,$6)',
      [id,a.assetKey,a.rank,a.reason,a.setBy,a.pinned]);
    await db.query('update atlas.entities set assets_revision=$2 where id=$1',[id,revision]);
    await db.query('commit');
    return pins.rows.length + rows.length;
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally { db.release(); }
}

export async function runAssetsPass(pool: pg.Pool, llm: Llm, limit: number, list = () =>
  editorialCandidates(process.env.EDITORIAL_ASSETS_URL ?? '', process.env.EDITORIAL_ASSETS_TOKEN ?? '')) {
  const eligible = await list().catch(() => {
    // Never propagate provider errors (which can include the URL and auth headers).
    throw new Error('Asset shortlist unavailable');
  });
  // Only the first-party eligible set and local evidence contribute to the checkpoint.
  const { rows } = await pool.query<Subject & {id:string; revision:string; assets_revision:string|null}>(`
    with subjects as (
      select e.id,e.slug,e.name,e.type,e.assets_revision,
        e.type='asset' and e.slug=any(string_to_array($1::text, ',')) as direct,
        case when e.type='asset' then array[]::text[] else array(
        select concat_ws(' ',i.title,i.summary) from atlas.entity_items i
        where i.main_entity_id=e.id and i.status='active' and i.merged_into_id is null
        order by i.occurred_at desc nulls last,i.id desc limit 7) end as evidence
      from atlas.entities e where e.status='active'
    ), changed as (
      select *,case when type='asset' then md5(jsonb_build_array(slug,type,direct)::text)
        else md5(jsonb_build_array(slug,name,type,evidence,$1::text)::text) end as revision,
        direct and not exists (
          select 1 from atlas.entity_assets a where a.entity_id=subjects.id and a.asset_key=subjects.slug
        ) and (select count(*) from atlas.entity_assets a where a.entity_id=subjects.id and a.pinned)<3 as missing
      from subjects
    ) select * from changed where missing or revision is distinct from assets_revision
      order by missing desc, direct desc,
        md5(id::text || date_trunc('hour',now() at time zone 'UTC')::text),id limit $2`,
    [eligible.map(a => a.assetKey).sort().join(','),limit]);
  let selectionFailed = 0;
  let persistenceFailed = 0;
  let noMatch = 0;
  for (const row of rows) {
    const {slug,type,name,evidence} = row;
    let picks: AssetPick[];
    try {
      picks = await chooseAssets({slug,type,name,evidence},eligible,llm);
    } catch {
      selectionFailed++;
      continue;
    }
    try {
      const linked = await replaceAssets(pool,row.id,row.revision,picks,row.assets_revision);
      if (!linked) noMatch++;
    } catch { persistenceFailed++; }
  }
  return { attempted: rows.length, noMatch, selectionFailed, persistenceFailed, failed: selectionFailed + persistenceFailed };
}
