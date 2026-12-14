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
  expect(llm).toHaveBeenCalledOnce();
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
  await expect(runAssetsPass({query} as unknown as pg.Pool,vi.fn(),1,async()=>{ throw new Error('offline'); })).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});
