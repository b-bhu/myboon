/** #1687. EM_TEST_ADMIN_URL must be local. The export relation and grant exist only
 * in this throwaway database. No private archive, real profiles or credentials. */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createThrowawayDatabase, type ThrowawayDatabase } from '../../atlas-schema/src/index.js';
import { loadEntityProfile, type ProfileApproval } from './profile.js';
import { loadReplayInputs } from './worker.js';

const adminUrl = process.env.EM_TEST_ADMIN_URL?.trim() ?? '';
const id = '01900000-0000-4000-8000-000000000001';
const other = '01900000-0000-4000-8000-000000000002';
const cutoff = '2026-05-03T00:00:00.000002Z';
const approvals: ProfileApproval[] = ['old', 'a', 'b', 'later', 'wrong-type'].map(batch_id => ({
  entity_id: id, batch_id, approved_at: cutoff,
}));

describe.skipIf(!adminUrl)('#1687 isolated profile reader', () => {
  let db: ThrowawayDatabase;
  let admin: pg.Pool;
  let worker: pg.Pool;
  const read = () => loadEntityProfile(worker, id, cutoff, approvals);

  beforeAll(async () => {
    db = await createThrowawayDatabase(adminUrl);
    admin = new pg.Pool({ connectionString: db.url });
    worker = new pg.Pool({ connectionString: db.url, options: '-c role=entity_worker', max: 1 });
    await admin.query(
      `insert into atlas.entities(id, slug, name, type, aliases, summary, created_at, updated_at)
       values ($1, 'one', 'City', 'organization', '{CITY}', 'new summary', '2026-05-01', '2026-05-04'),
              ($2, 'two', 'City', 'organization', '{CITY}', 'other summary', '2026-05-01', '2026-05-01')`,
      [id, other],
    );
    await admin.query(
      `insert into atlas.entity_items(item_key, title, main_entity_id, occurred_at, created_at, updated_at)
       values ('old','known',$1,'2026-05-01','2026-05-02','2026-05-02'),
              ('late','backdated',$1,'2026-05-01','2026-05-04','2026-05-04'),
              ('edit','edited',$1,'2026-05-01','2026-05-01','2026-05-04'),
              ('event','future event',$1,'2026-05-04','2026-05-01','2026-05-01'),
              ('other','other entity',$2,'2026-05-01','2026-05-01','2026-05-01')`,
      [id, other],
    );
    await admin.query(`
      create table if not exists atlas.entity_knowledge (
        entity_id uuid not null, batch_id text not null, entity_type text not null, proposed_subtype text,
        fields jsonb not null, research jsonb not null default '[]', review_flags jsonb not null default '[]',
        source_batch text not null, recorded_at timestamptz not null, primary key (entity_id, batch_id)
      );
      grant select on atlas.entity_knowledge to entity_worker;
      create policy legacy_test_reader on atlas.entity_knowledge for select to entity_worker using (true);
    `);
    const fact = (value: string) => ({ value, sources: ['fixture-' + value] });
    for (const [entity, batch, type, time, value] of [
      [id, 'old', 'organization', '2026-05-01T00:00:00Z', 'old'],
      [id, 'a', 'organization', '2026-05-03T00:00:00.000001Z', 'earlier'],
      [id, 'b', 'organization', cutoff, 'latest'],
      [id, 'later', 'organization', '2026-05-03T00:00:00.000003Z', 'future'],
      [id, 'wrong-type', 'asset', cutoff, 'mismatch'],
      [other, 'a', 'organization', cutoff, 'alias'],
      [id, 'absent', 'organization', cutoff, 'unapproved'],
    ]) {
      const fields = { description: fact(value!), ...(batch === 'old' ? { industry: fact('books') } : {}) };
      await admin.query(
        `insert into atlas.entity_knowledge(entity_id,batch_id,entity_type,fields,recorded_at,source_batch)
         values ($1,$2,$3,$4,$5,'export')`, [entity, batch, type, fields, time],
      );
    }
  });

  afterAll(async () => {
    await worker?.end();
    await admin?.end();
    await db?.drop();
  });

  it('restricts SQL by UUID, resolved type, recording cutoff and approved batch, keeping microseconds', async () => {
    expect(await read()).toMatchObject({
      availability: 'available', profile: { fields: {
        description: { value: 'latest', batch_id: 'b', recorded_at: cutoff, sources: ['fixture-latest'] },
        industry: { value: 'books', batch_id: 'old', sources: ['fixture-books'] },
      } },
    });
  });

  it('holds summary, item revisions and approvals to the same historical cutoff', async () => {
    const historical = await loadReplayInputs(admin, id, cutoff, approvals);
    expect(historical?.entity.summary).toBeNull();
    expect(historical?.items.map(item => item.title)).toEqual(['known']);
    expect(historical?.knowledge.profile?.fields.description?.value).toBe('latest');
    const earlier = await loadReplayInputs(admin, id, '2026-05-02T12:00:00Z', approvals);
    expect(earlier?.knowledge.availability).toBe('missing');
    const later = await loadReplayInputs(admin, id, '2026-05-05T12:00:00Z', approvals);
    expect(later?.entity.summary).toBe('new summary');
    expect(later?.items).toHaveLength(4);
    expect(later?.knowledge.profile?.fields.description?.value).toBe('future');
  });

  it('does not enqueue work behind a saturated pool', async () => {
    const busy = await worker.connect();
    try {
      expect(await read()).toMatchObject({ availability: 'unavailable', profile: null });
      expect(worker.waitingCount).toBe(0);
    } finally {
      busy.release();
    }
  });

  it('recovers from a real query timeout without tying up the worker pool', async () => {
    const blocker = await admin.connect();
    try {
      await blocker.query('begin');
      await blocker.query('lock table atlas.entity_knowledge in access exclusive mode');
      expect(await read()).toEqual({ availability: 'unavailable', profile: null, reason: 'timeout' });
    } finally {
      await blocker.query('rollback');
      blocker.release();
    }
    expect((await read()).availability).toBe('available');
  });

  it.each([
    ['revoke select on atlas.entity_knowledge from entity_worker', 'grant select on atlas.entity_knowledge to entity_worker'],
    ['alter table atlas.entity_knowledge rename column fields to bad', 'alter table atlas.entity_knowledge rename column bad to fields'],
    ['alter table atlas.entity_knowledge rename to missing', 'alter table atlas.missing rename to entity_knowledge'],
  ])('fails safely after %s', async (change, restore) => {
    await admin.query(change);
    try {
      expect(await read()).toEqual({ availability: 'unavailable', profile: null, reason: 'read_failed' });
    } finally {
      await admin.query(restore);
    }
  });
});
