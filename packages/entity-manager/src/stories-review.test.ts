import { it,expect,vi } from 'vitest';
import { reviewStories,overrideStory,type Repository } from './stories-review.js';
import type pg from 'pg';
it('previews without mutation, resumes interrupted reviews and reports concurrent additions',async()=>{
  const rows=['cause','coordination'].map(id=>({id,story_revision:'1',title:id,summary:null,main_entity_id:'e'}));
  const seen = new Map<string,boolean>();
  const repo:Repository={
    pending:async after=>rows.filter(r=>(!after||r.id>after)&&!seen.has(r.id)),
    set:async(row,value)=>{seen.set(row.id,value);},
    report:async()=>({digest:'d',pending:rows.length-seen.size,entities:[]}),
  };
  const llm=vi.fn(async(messages:{content:string}[])=>JSON.stringify({readerValue:messages[1]?.content.includes('cause'),readerReason:'reviewed'}));
  await reviewStories(repo,'preview',llm);
  expect(seen.size).toBe(0);
  llm.mockImplementationOnce(async()=>{throw new Error('offline');});
  const failed=await reviewStories(repo,'apply',llm);
  expect(failed).toMatchObject({pending:1,failed:1});
  expect(seen.get('coordination')).toBe(false);
  llm.mockClear();
  await reviewStories(repo,'apply',llm);
  expect(llm).toHaveBeenCalledOnce();
  expect(seen.get('cause')).toBe(true);
  rows.push({...rows[0]!,id:'addition'});
  expect((await reviewStories(repo,'report',llm)).pending).toBe(1);
});
it('rejects malformed overrides and propagates permission and stale revision failures',async()=>{
  const query=vi.fn();
  const db={query} as unknown as pg.Pool;
  await expect(overrideStory(db,'i','public','')).rejects.toThrow('Ineligible item');
  expect(query).not.toHaveBeenCalled();
  for(const message of ['Forbidden','Review conflict']){
    query.mockRejectedValueOnce(new Error(message));
    await expect(overrideStory(db,'i','clear','recheck','1')).rejects.toThrow(message);
  }
});
