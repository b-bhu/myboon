import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import { replay } from './replay.js';
import { disable, dispatch, enqueue, restart, start } from './worker.js';

const url = process.env.MARKET_ANALYST_TEST_ADMIN_URL;

describe.skipIf(!url)('isolated evaluation database', () => {
  let db: Awaited<ReturnType<typeof createThrowawayDatabase>>;
  let admin: pg.Client;

  beforeAll(async () => {
    db = await createThrowawayDatabase(url!);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  }, 90000);

  afterAll(async () => {
    await admin?.end();
    await db?.drop();
  });

  async function counts() {
    const tables = ['atlas.entity_items', 'atlas.notification_events', 'atlas.latest_updates', 'atlas.signals'];
    const result: Record<string, number> = {};
    for (const table of tables) {
      const { rows } = await admin.query(`select count(*)::int as n from ${table}`);
      result[table] = rows[0].n;
    }
    return result;
  }

  it('leaves public data and notifications unchanged through replay, disable and restart', { timeout: 30000 }, async () => {
    await admin.query(`insert into atlas.signals(signal_id,schema_version,source,source_id,type,text,occurred_at,raw_ids,link,numbers)
      values ('eval-sentinel',1,'tokens_xyz','eval-sentinel','news','sentinel',now(),'{}','https://example.test/eval-sentinel','{}')`);
    const before = await counts();
    expect(before['atlas.signals']).toBe(1);
    const report = replay('synthetic-v1', 'offline');
    expect(report.publicSideEffects).toBe(0);
    let worker = start({ MARKET_ANALYST_ENABLED: 'true' }, report.cutoff);
    worker = enqueue(worker, { key: 'shadow-1', cutoff: report.cutoff + 1 });
    const disabled = disable(worker);
    const resumed = restart(disabled, report.cutoff + 2);
    expect(dispatch(resumed).status).toBe('blocked');
    expect(await counts()).toEqual(before);
  });
});
