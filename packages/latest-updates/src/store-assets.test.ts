import { editorialCandidates } from '@myboon/shared/latest-updates';
import type pg from 'pg';
import { afterEach, expect, it, vi } from 'vitest';
import { loadRunConfig } from './config.js';
import { passingCase } from './fixtures.js';
import { runOnce } from './runner.js';
import { createPgStore } from './store.js';

afterEach(() => { vi.restoreAllMocks(); });

// Stub only the database wire and provider. Exercise the real shortlist decoder,
// editor prompt, write bar, attachment selection and transactional store calls.
async function publish(mode: 'asset' | 'event' | 'unlinked' | 'unavailable' | 'expired' | 'removed' | 'failed') {
  const { bundle, draft } = passingCase();
  const entity = mode === 'event' ? {...bundle.entity, type:'event', slug:'etf-flows'} : bundle.entity;
  const item = bundle.new_items[0]!;
  const links = mode === 'unlinked' ? [] : [
    {asset_key:'ineligible', set_by:'model', pinned:false},
    {asset_key:'bitcoin', set_by:mode === 'event' ? 'manual' : 'identity', pinned:mode === 'event'},
    {asset_key:'ethereum', set_by:'model', pinned:false},
  ];
  const info = vi.spyOn(console,'info').mockImplementation(() => {});
  const warn = vi.spyOn(console,'warn').mockImplementation(() => {});
  const attachmentParams: unknown[][] = [];
  const query = vi.fn(async (sql:string, args:unknown[] = []) => {
    if (sql.includes('with w as')) return {rows:[{entity_id:entity.id,slug:entity.slug,
      newest_item_id:item.id,occurred_at:new Date(item.occurred_at!),errors:0}]};
    if (sql.includes('from atlas.entities where')) return {rows:[entity]};
    if (sql.includes('from atlas.entity_items') && sql.includes('occurred_at >=')) return {rows:[item]};
    if (sql.includes('from atlas.entity_assets where')) return {rows:links};
    if (sql.includes('insert into atlas.latest_update_runs')) return {rows:[{id:'run'}]};
    if (sql.includes('insert into atlas.latest_updates')) return {rows:[{id:'post'}]};
    if (sql.includes('insert into atlas.latest_update_assets')) {
      if (mode === 'failed') throw new Error('private database detail');
      attachmentParams.push(args);
      return {rowCount:1};
    }
    return {rows:[]};
  });
  const pool = {query, connect:async()=>({query,release:vi.fn()})} as unknown as pg.Pool;
  const provider = vi.fn(async () => {
    const second = provider.mock.calls.length === 2;
    if ((second && mode === 'expired') || mode === 'unavailable') throw new Error('private provider detail');
    const assets = second && mode === 'removed' ? [{coinId:'ethereum'}] : [{coinId:'ethereum'},{coinId:'bitcoin'}];
    return Response.json({asOf:'2026-01-01',expiresAt:'2027-01-01',assets});
  });
  const store = createPgStore(pool, () => editorialCandidates('fixture','private token',provider,Date.parse(bundle.now)));
  const llm = vi.fn(async (messages:{content:string}[]) => JSON.stringify({
    ...draft, decision:'write',reason:'private editorial decision',
    claims:[{text:'Bitcoin fell below $75,000.',source_item_id:item.id,source_signal_id:null}],
  }));
  const errors: string[] = [];
  const summary = await runOnce({store,llm,config:loadRunConfig({}),now:()=>new Date(bundle.now),log:line=>errors.push(line)});
  const logs = JSON.stringify([info.mock.calls,warn.mock.calls,errors]);
  expect(logs).not.toContain('private');
  expect(logs).not.toContain(draft.body.slice(0,20));
  const publication = info.mock.calls.length ? JSON.parse(info.mock.calls[0]![0]) : null;
  return {summary, provider, publication, prompt:llm.mock.calls[0]![0][1]!.content, attachmentParams, query, logs};
}

it.each(['asset','event'] as const)('passes ranked eligible keys from a linked %s through publication',async mode=>{
  const result = await publish(mode);
  expect(result.summary.published).toBe(1);
  expect(result.provider).toHaveBeenCalledTimes(2);
  expect(result.prompt).toContain('RANKED ASSET KEYS: ["bitcoin","ethereum"]');
  expect(result.attachmentParams).toEqual([['post',1,'bitcoin','coin:bitcoin',null,null,['perps'],expect.any(String),'Bitcoin','BTC']]);
  expect(result.logs).toContain('attached');
});

it.each([
  ['unlinked',0,'unlinked'],['unavailable',1,'shortlist_failed'],['expired',2,'shortlist_failed'],['removed',2,'no_eligible_match'],
] as const)('publishes prose and distinguishes %s', async (mode,calls,status)=>{
  const result = await publish(mode);
  expect(result.summary.published).toBe(1);
  expect(result.provider).toHaveBeenCalledTimes(calls);
  expect(result.attachmentParams).toEqual([]);
  expect(result.logs).toContain(status);
  expect(result.publication).toMatchObject({
    publicationShortlist: mode === 'expired' ? 'failed' : mode === 'removed' ? 'validated' : 'not_checked',
    eligibleAtPublication: mode === 'removed' ? ['ethereum'] : null,
    editorShortlistObservedAt: calls === 2 ? expect.any(String) : null,
    publicationShortlistObservedAt: mode === 'removed' ? expect.any(String) : null,
    requestedKeys: [], savedKeys: [],
  });
});

it('rolls back attachment persistence failure and only logs a safe failure code',async()=>{
  const result = await publish('failed');
  expect(result.summary.failed).toBe(1);
  expect(result.query).toHaveBeenCalledWith('rollback');
  expect(result.logs).toContain('store_failure');
  expect(result.logs).not.toContain('latest_assets_published');
});
