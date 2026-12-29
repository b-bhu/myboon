import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThrowawayDatabase, type ThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import { loadEntityProfile } from '../profile.js';
import { loadReplayInputs } from '../worker.js';
import { claim, finish, runEnrichmentPass, schedule, type EnrichmentOptions } from './jobs.js';
import { refresh } from './refresh.js';
import { company, document, fake, purpose, response, sources } from './fixtures.v1.js';

const url = process.env.EM_TEST_ADMIN_URL?.trim() ?? '';
const id = company.entity_id;
const opts: EnrichmentOptions = {
  registry: { [id]: sources }, limit: 2, providerVersion: 'v1', days: { public_company: 8 },
  fetchImpl: fake(response(company, { purpose, industry: 'Energy' })),
};
const llm = vi.fn(async () => '[]');
const verify = (fields: Record<string,unknown> = { purpose }) =>
  refresh(company, sources, { llm, fetchImpl: fake(response(company, fields)) });

describe.skipIf(!url)('#1689 isolated approval boundaries', () => {
  let db: ThrowawayDatabase;
  let admin: pg.Pool;
  let worker: pg.Pool;
  let service: pg.Pool;
  const enroll = async (proposal: string|null = null) => (await service.query(
    "select atlas.approve_profile_identity($1,'public_company','operator',$2) as id", [id,proposal])).rows[0].id;
  const start = async () => {
    await enroll();
    await schedule(worker,opts);
    return (await claim(worker))!;
  };
  const count = async () => (await admin.query('select count(*)::int as n from atlas.entity_knowledge')).rows[0].n;
  const times = async (column: 'approved_at'|'revoked_at') => {
    const stamp = (expr: string) => "to_char((" + expr + ") at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')";
    const { rows } = await admin.query('select ' + stamp(column) + ' as exact,' +
      stamp(column + " - interval '1 microsecond'") + ' as before from atlas.profile_batch_approvals order by ' + column + ' desc nulls last');
    return rows[0] as { exact: string; before: string };
  };
  beforeAll(async () => {
    db = await createThrowawayDatabase(url);
    admin = new pg.Pool({ connectionString: db.url });
    worker = new pg.Pool({ connectionString: db.url, options: '-c role=entity_worker' });
    service = new pg.Pool({ connectionString: db.url, options: '-c role=service_role' });
    await admin.query("insert into atlas.entities(id,name,type,slug) values ($1,'North Wing','organization','north-wing')", [id]);
  });
  beforeEach(async () => {
    await admin.query('truncate atlas.profile_batch_approvals, atlas.profile_refresh_jobs, atlas.profile_identities, atlas.entity_knowledge');
    await admin.query("update atlas.entities set name='North Wing' where id=$1", [id]);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await Promise.all([worker?.end(), service?.end(), admin?.end()]);
    await db?.drop();
  });

  it('does not enroll an unapproved or unmapped proposal, withdrawing the exact grant on undo', async () => {
    const proposal = (await admin.query("insert into atlas.entity_proposals(name) values ('North Wing') returning id")).rows[0].id;
    await expect(enroll(proposal)).rejects.toThrow();
    await admin.query("update atlas.entity_proposals set disposition='approved' where id=$1", [proposal]);
    await admin.query("insert into atlas.entity_proposal_reviews(proposal_id,decision,actor,reason,evidence_refs,observation_ids) values ($1,'approved','operator','synthetic','{}','{}')", [proposal]);
    expect(await schedule(worker,opts)).toBe(0);
    expect(await claim(worker)).toBeNull();
    const grant = await enroll(proposal);
    expect(await enroll(proposal)).toBe(grant);
    expect(await runEnrichmentPass(worker,llm,opts)).toEqual({ partial: 1 });
    await admin.query("update atlas.entity_proposals set disposition='collecting' where id=$1", [proposal]);
    expect((await loadEntityProfile(worker,id,'2099-01-01T00:00:00Z')).availability).toBe('missing');
    expect(await schedule(worker,opts)).toBe(0);
  });

  it('reads clean facts only inside exact database approval intervals, including operator replay', async () => {
    const job = await start();
    const result = await finish(worker,job,await verify({ purpose, industry: 'Wind', founding_year: 3000 }));
    expect(result).toMatchObject({ status: 'partial', coverage: { founding_year: 'review' } });
    const approved = await times('approved_at');
    expect((await loadEntityProfile(worker,id,approved.before)).availability).toBe('missing');
    const at = await loadEntityProfile(worker,id,approved.exact);
    expect(at.profile?.fields.purpose?.value).toBe(purpose);
    expect(at.profile?.fields.founding_year).toBeUndefined();
    expect(JSON.stringify(at)).not.toContain('271828');
    vi.stubEnv('ENTITY_MANAGER_PROFILE_ENRICHMENT','true');
    try {
      expect((await loadReplayInputs(admin,id,approved.exact))?.knowledge.profile?.fields.purpose?.value).toBe(purpose);
    } finally { vi.unstubAllEnvs(); }
    await expect(admin.query("update atlas.entity_knowledge set fields='{}'")).rejects.toThrow('immutable');
    await expect(worker.query('select * from atlas.profile_refresh_jobs')).rejects.toThrow();
    await expect(worker.query("select atlas.approve_profile_identity($1,'public_company','fake')", [id])).rejects.toThrow();
    await service.query("select atlas.revoke_profile_batch($1,$2,'operator')", [id,result.batch_id]);
    const revoked = await times('revoked_at');
    expect((await loadEntityProfile(worker,id,revoked.before)).profile?.fields.purpose?.value).toBe(purpose);
    expect((await loadEntityProfile(worker,id,revoked.exact)).availability).toBe('missing');
    expect((await loadEntityProfile(worker,id,revoked.exact,[{
      entity_id: id, batch_id: result.batch_id!, approved_at: approved.exact,
    }])).availability).toBe('missing');
    await runEnrichmentPass(worker,llm,{ ...opts, providerVersion: 'v2' });
    expect(await count()).toBe(1);
  });

  it('coalesces approval, signal, source changes and scheduled checks across retries', async () => {
    await enroll();
    expect((await Promise.all([schedule(worker,opts),schedule(worker,opts)])).sort()).toEqual([0,1]);
    const jobs = (await Promise.all([claim(worker),claim(worker)])).filter(job => !!job);
    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    const verified = await verify({ purpose, industry: 'Energy' });
    const outcomes = await Promise.all([finish(worker,job,verified),finish(worker,job,verified)]);
    expect(outcomes.map(row => row.status).sort()).toEqual(['ineligible','partial']);
    expect(await count()).toBe(1);
    const signal = async (sid: string, text: string) => {
      await admin.query("insert into atlas.signals(signal_id,schema_version,source,source_id,type,text,link) values ($1,1,'tokens_xyz',$1,'news',$2,'https://example.org')",[sid,text]);
      await admin.query("insert into atlas.decisions(schema_version,signal_id,analyst_version,decision_type,decision,reason,targets,handoff,em_status) values(1,$1,'a','file','keep','x','[]',$2,'pending')",
        [sid,{ entity: { slug: 'north-wing' }, signal: { text } }]);
      const { rows } = await worker.query("select * from atlas.em_claim('fixture')");
      await worker.query("select atlas.em_finish($1,$2,'parked')", [rows[0].decision_id,rows[0].claim_token]);
    };
    await signal('one','Stocks fell');
    expect(await schedule(worker,opts)).toBe(0);
    await signal('two','North Wing appoints a new CEO');
    await signal('three','North Wing changes its ticker');
    expect(await schedule(worker,opts)).toBe(1);
    const changed = (await claim(worker))!;
    expect(changed.trigger).toBe('signal');
    expect((await finish(worker,changed,await verify({ purpose, industry: 'Energy' }))).status).toBe('unchanged');
    const v2 = { ...opts,providerVersion: 'v2' };
    expect(await schedule(worker,v2)).toBe(1);
    const version = (await claim(worker))!;
    expect(version.trigger).toBe('version');
    await finish(worker,version,verified);
    expect(await schedule(worker,v2)).toBe(0);
    await admin.query("update atlas.profile_identities set next_check = now() - interval '1 day'");
    await schedule(worker,v2);
    const expired = (await claim(worker))!;
    expect(expired.trigger).toBe('scheduled');
    await admin.query("update atlas.profile_refresh_jobs set lease_until = now() - interval '1 minute' where id=$1", [expired.id]);
    const recovered = (await claim(worker))!;
    expect(recovered.refresh_key).toBe(expired.refresh_key);
    expect((await finish(worker,expired,verified)).status).toBe('ineligible');
    expect((await finish(worker,recovered,verified)).status).toBe('unchanged');
    expect(await count()).toBe(1);
  });

  it('stages an incomplete minimum and rechecks identity under the write lock', async () => {
    const job = await start();
    expect((await finish(worker,job,await verify({ industry: 'Power' }))).status).toBe('review');
    expect(await count()).toBe(0);
    await schedule(worker,{ ...opts,providerVersion: 'v2' });
    const current = (await claim(worker))!;
    await admin.query("update atlas.entities set name='North Wing.US' where id=$1",[id]);
    expect((await finish(worker,current,await verify())).status).toBe('ineligible');
    expect(await count()).toBe(0);
  });

  it('requires a still-approved explanation for optional deltas at the exact read cutoff', async () => {
    const first = await finish(worker,await start(),await verify());
    await runEnrichmentPass(worker,llm,{ ...opts,providerVersion:'2',fetchImpl:fake(response(company,{ industry:'Energy' })) });
    expect(await count()).toBe(2);
    await service.query("select atlas.revoke_profile_batch($1,$2,'operator')", [id,first.batch_id]);
    const revoked = await times('revoked_at');
    expect((await loadEntityProfile(worker,id,revoked.before)).profile?.fields.industry?.value).toBe('Energy');
    expect((await loadEntityProfile(worker,id,revoked.exact)).availability).toBe('missing');
    await runEnrichmentPass(worker,llm,{ ...opts,providerVersion:'3',fetchImpl:fake(response(company,{
      description:'Manufactures industrial turbines for power plants.',
    })) });
    const again = await loadEntityProfile(worker,id,'2099-01-01T00:00:00Z');
    expect(again.profile?.fields.industry?.value).toBe('Energy');
    expect(again.profile?.fields.purpose).toBeUndefined();
  });

  it('keeps machine approvals visible alongside legacy overrides without granting raw reads', async () => {
    await finish(worker,await start(),await verify());
    await admin.query("insert into atlas.entity_knowledge(entity_id,batch_id,entity_type,fields,source_batch,recorded_at) values($1,'legacy','organization',$2,'archive',now())",
      [id,{industry:{value:'Archive',sources:['official']}}]);
    const approvals = [{entity_id:id,batch_id:'legacy',approved_at:'2020-01-01T00:00:00Z'}];
    const read = (pool: pg.Pool) => loadEntityProfile(pool,id,'2099-01-01T00:00:00Z',approvals,true);
    await expect(worker.query('select * from atlas.entity_knowledge')).rejects.toThrow();
    const restricted = await read(worker);
    expect(restricted.profile?.fields.purpose?.value).toBe(purpose);
    expect(restricted.profile?.fields.industry).toBeUndefined();
    expect((await read(admin)).profile?.fields).toMatchObject({purpose:{value:purpose},industry:{value:'Archive'}});
  });

  it.each([
    ['Effective from: 2099-08-10','document'],
    ['Name: Other Bank\nID: 90','document'],
    ['Effective from: 2099-08-10','filing'],
    ['Name: Other Bank\nCIK: 0000000090','filing'],
  ])('rejects %s beyond the opening lines of a %s',async (section,kind) => {
    await enroll();
    const cik = '0001234567';
    const header = kind === 'filing' ? 'CIK: ' + cik : 'ID: 31';
    const text = ['Name: North Wing',header,...Array(10).fill('Other disclosures'),section,'Purpose: ' + purpose].join('\n');
    const fetchImpl = async (url: string|URL|Request) => String(url).includes('submissions') ? fake({
      name:company.name,cik,filings:{recent:{form:['10-K'],accessionNumber:['0001234567-26-123456'],primaryDocument:['wing.htm']}},
    })() : new Response(text);
    const extract = vi.fn(async () => JSON.stringify([{field:'purpose',value:purpose,quote:'Purpose: ' + purpose}]));
    await runEnrichmentPass(worker,extract,{ ...opts,secAgent:'fixture',fetchImpl,registry:{[id]:kind === 'filing' ? {cik} : {document}} });
    expect(await count()).toBe(0);
    expect((await loadEntityProfile(worker,id,'2099-01-01T00:00:00Z')).availability).toBe('missing');
    expect(extract).not.toHaveBeenCalled();
  });

  it('quarantines an issuer mismatch even when its pinned SEC provider is down',async () => {
    await enroll();
    const fetchImpl = async (url: string|URL|Request) => {
      if (String(url).includes('sec.gov')) throw Error('unavailable');
      return fake(response(company,{purpose,issuer_id:'0009999999'}))();
    };
    const result = await runEnrichmentPass(worker,llm,{ ...opts,secAgent:'fixture',fetchImpl,
      registry:{ [id]:{ ...sources,cik:'0001234567' } } });
    expect(result).toEqual({review:1});
    expect(await count()).toBe(0);
  });

  it.each([
    ['<h2>Other Bank (ID: 90)</h2>', false],
    ['<h2>North Wing (ID: 31)</h2>', true],
    ['<table><tr><th>Name</th><td>Other Bank</td></tr><tr><th>ID</th><td>90</td></tr></table>', false],
    ['<h2>Another business</h2>', false],
    ['<h2>Another business</h2><p>Name: North Wing</p><p>ID: 31</p>', true],
    ['<p>Effective from: 2020-01-01</p>', true],
    ['<table><tr><th>Name</th><td>North Wing</td></tr><tr><th>ID</th><td>31</td></tr>', true],
  ] as const)('limits a purpose label to a verified section after %s',async (boundary,valid) => {
    await enroll();
    const value = 'Provides consumer loans and checking accounts.';
    const quote = 'Purpose: ' + value;
    const content = boundary.endsWith('</tr>') ? '<tr><th>Purpose</th><td>' + value + '</td></tr></table>' : '<p>' + quote + '</p>';
    const page = '<p>Name: North Wing</p><p>ID: 31</p>' + boundary + content;
    const extract = async () => JSON.stringify([{field:'purpose',value,quote}]);
    await runEnrichmentPass(worker,extract,{ ...opts,registry:{[id]:{document}},fetchImpl:async () => new Response(page) });
    expect(await count()).toBe(valid ? 1 : 0);
    const read = await loadEntityProfile(worker,id,'2099-01-01T00:00:00Z');
    expect(read.profile?.fields.purpose?.value).toBe(valid ? value : undefined);
  });

  it('rolls back a failed approval, fences revoked leases and preserves prior values through outages', async () => {
    const job = await start();
    const verified = await verify();
    await admin.query("alter table atlas.profile_batch_approvals add constraint interrupt check (false)");
    try { await expect(finish(worker,job,verified)).rejects.toThrow('interrupt'); }
    finally { await admin.query('alter table atlas.profile_batch_approvals drop constraint interrupt'); }
    expect(await count()).toBe(0);
    expect((await finish(worker,job,verified)).status).toBe('partial');
    const v2 = { ...opts,providerVersion: '2' };
    const outage = { ...v2,fetchImpl: async () => { throw Error('secret'); } };
    expect(await runEnrichmentPass(worker,llm,outage)).toEqual({ retry: 1 });
    expect(await claim(worker)).toBeNull();
    await admin.query("update atlas.profile_refresh_jobs set next_check=now() where status='retry'");
    expect(await runEnrichmentPass(worker,llm,{ ...v2,fetchImpl: fake(response(company,{ industry:'Power' })) })).toEqual({ partial: 1 });
    expect((await loadEntityProfile(worker,id,'2099-01-01T00:00:00Z')).profile?.fields).toMatchObject({
      purpose: { value: purpose }, industry: { value: 'Power' },
    });
    await schedule(worker,{ ...opts,providerVersion: '3' });
    const final = (await claim(worker))!;
    await service.query("select atlas.revoke_profile_identity($1,'operator')", [await enroll()]);
    expect((await finish(worker,final,verified)).status).toBe('ineligible');
    expect(await count()).toBe(2);
  });
});
