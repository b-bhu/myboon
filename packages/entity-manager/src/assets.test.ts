import { expect,it,vi } from 'vitest';
import { editorialIdentities,editorialCandidates } from '@myboon/shared/latest-updates';
import { chooseAssets,availableRanks,validatedAssets } from './assets.js';
import { runAssetsPass } from './assets-worker.js';
import type pg from 'pg';

const subject = {slug:'bitcoin',type:'asset',name:'Bitcoin',evidence:[]};
it('resolves approved identities without model calls and never infers a mint from a ticker',async()=>{
  const llm=vi.fn(async()=> '{"assets":[]}');
  expect((await chooseAssets(subject,editorialIdentities,llm))[0]?.assetKey).toBe('bitcoin');
  expect(llm).not.toHaveBeenCalled();
  expect(await chooseAssets({...subject,slug:'btc'},editorialIdentities,llm)).toEqual([]);
  expect(await chooseAssets({...subject,slug:'btc',evidence:['BTC']},editorialIdentities,llm)).toEqual([]);
  expect(llm).not.toHaveBeenCalled();
});
it('checks shortlist freshness on receipt, including a first request that builds the cache', async () => {
  const start = Date.parse('2026-12-14T00:00:00Z');
  const stamp = (ms: number) => new Date(start + ms).toISOString();
  const clock = vi.spyOn(Date, 'now');
  const read = (asOf: number, expiresAt: number) => {
    clock.mockReturnValue(start);
    return editorialCandidates('url', 'fixture', async () => {
      clock.mockReturnValue(start + 50);
      return Response.json({ asOf: stamp(asOf), expiresAt: stamp(expiresAt), assets: [{ coinId: 'bitcoin' }] });
    });
  };
  try {
    await expect(read(10, 5000)).resolves.toMatchObject([{ assetKey: 'bitcoin' }]);
    await expect(read(51, 5000)).rejects.toThrow('Invalid editorial assets');
    await expect(read(-5000, 50)).rejects.toThrow('Invalid editorial assets');
  } finally {
    clock.mockRestore();
  }
});
it('rechecks eligibility and rejects invalid candidates or invented addresses',async()=>{
  const btc = editorialIdentities[0]!;
  const req=async()=>Response.json({asOf:'2026-01-01',expiresAt:'2027-01-01',assets:[{coinId:'bitcoin'}]});
  expect(await editorialCandidates('url','secret',req,Date.parse('2026-06-01'))).toEqual([btc]);
  await expect(editorialCandidates('url','secret',req,Date.parse('2028-06-01'))).rejects.toThrow();
  const pick = {assetKey:'bitcoin',reason:'CPI moved BTC'};
  expect(()=>validatedAssets([pick],[])).toThrow();
  expect(()=>validatedAssets([{...pick,mint:'bad'}],[btc])).toThrow();
  expect(availableRanks(validatedAssets([pick,pick],[btc]),[{rank:1,asset_key:'solana'}])).toMatchObject([{rank:2,assetKey:'bitcoin'}]);
  const query=vi.fn();
  await expect(runAssetsPass({query} as unknown as pg.Pool,vi.fn(),1,async()=>{ throw new Error('offline'); })).rejects.toThrow('Asset shortlist unavailable');
  expect(query).not.toHaveBeenCalled();
});

it('distinguishes empty selections, invalid model output and failed persistence without exposing data', async () => {
  const rows = ['btc', 'cpi', 'bitcoin'].map(slug => ({
    ...subject, id:slug, slug, type:slug === 'cpi' ? 'event' : 'asset', evidence:['private evidence'],
  }));
  const query = vi.fn(async () => ({rows}));
  const db = { query: vi.fn(async (sql:string) => {
    if (sql.includes('insert into atlas.entity_assets')) throw new Error('private failure');
    return {rows: sql.includes('for update') ? [{}] : []};
  }), release: vi.fn() };
  const pool = {query, connect:async()=>db} as unknown as pg.Pool;
  const llm = vi.fn(async () => '{"assets":[{"assetKey":"unknown","reason":"private"}]}');
  const result = await runAssetsPass(pool,llm,3,async()=>[...editorialIdentities]);
  expect(result).toEqual({attempted:3,noMatch:1,selectionFailed:1,persistenceFailed:1,failed:2});
  expect(llm).toHaveBeenCalledOnce();
  expect(db.query).toHaveBeenCalledWith('rollback');
});
