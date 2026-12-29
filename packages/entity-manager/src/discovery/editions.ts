import type pg from 'pg';
import { BOUNDED_PUBLICATION_ENABLED } from './ranking.js';
import { checkEdition, fingerprint, type RefreshOptions } from './refresh.js';
import { readSnapshotRows } from './snapshot.js';

type Status = 'disabled' | 'busy' | 'failed' | 'superseded' | 'unchanged' | 'published';

/** A dedicated session holds the advisory lock across model work, but no
 * transaction or V4 claim. Closing the session always releases its lock. */
export async function refreshEditions(pool: pg.Pool, options: RefreshOptions): Promise<Status> {
  if (!options.rank && !BOUNDED_PUBLICATION_ENABLED) return 'disabled';
  const client = await pool.connect();
  // pg only forwards idle client errors to the pool. A disconnect between
  // queries also releases our advisory lock, so discard the ranking.
  let sessionLost = false;
  const onDisconnect = () => { sessionLost = true; };
  client.on('error', onDisconnect);
  try {
    const lock = await client.query("select pg_try_advisory_lock(hashtextextended('atlas.story_editions', 0)) as held");
    if (!lock.rows[0]?.held) return 'busy';
    await client.query('begin isolation level repeatable read read only');
    const snapshot = await readSnapshotRows(client);
    const { rows: [previous] } = await client.query<{ id: string; fingerprint: string }>(
      'select id, fingerprint from atlas.story_editions where replaced_at is null');
    await client.query('commit');

    const check = await checkEdition(snapshot, previous?.fingerprint, options);
    if (sessionLost || check.status === 'failed') return 'failed';

    // Both the input and the head we observed must still match. The recheck
    // and the write share a snapshot, even when selection took several minutes.
    await client.query('begin isolation level repeatable read');
    const current = await readSnapshotRows(client);
    if (fingerprint(current) !== check.key) return 'superseded';
    const { rows: [head] } = await client.query(
      'select id, validated_at <= $1 as fresh from atlas.story_editions where replaced_at is null for update',
      [snapshot.cutoff]);
    if (head?.id !== previous?.id || (head && !head.fresh)) return 'superseded';
    if (check.status === 'unchanged') {
      await client.query('update atlas.story_editions set validated_at=$1 where id=$2', [current.cutoff, head.id]);
    } else {
      if (head) await client.query('update atlas.story_editions set replaced_at=$1 where id=$2', [current.cutoff, head.id]);
      await client.query('insert into atlas.story_editions(reviewed, evidence_cutoff, fingerprint, validated_at, result) ' +
        'values($1,$2,$3,$4,$5)', [snapshot.reviewed, snapshot.cutoff, check.key, current.cutoff, check.result]);
    }
    await client.query('commit');
    return check.status;
  } catch {
    // No provider bodies, credentials, or evidence in logs. Disconnecting
    // rolls back any open transaction, including an interrupted replacement.
    return 'failed';
  } finally {
    client.release(true);
    client.off('error', onDisconnect);
  }
}

export async function pruneEditions(pool: pg.Pool, maxAgeMinutes: number) {
  await pool.query('delete from atlas.story_editions where id in (' +
    "select id from atlas.story_editions where replaced_at < now() - make_interval(mins => $1) " +
    'order by replaced_at limit 64)', [maxAgeMinutes]);
}
