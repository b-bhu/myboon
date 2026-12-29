import { describe, expect, it, vi } from 'vitest';
import { parseCommand } from './cli.js';
import { checkSelection, digest, planHistory, validatePlan, type Context, type RawInput } from './plan.js';

const entityId = '01900000-0000-4000-8000-000000000001';
const cutoff = '2025-02-01T00:00:00Z';
const event = '2020-01-01T00:00:00.000000Z';
function report(i:number,when=event):RawInput {
  const signalId = 'source-' + i;
  return {
    entityId, decisionId:entityId.slice(0,-1)+i, signalId, source:'tokens_xyz',sourceId:signalId,
    occurredAt:when,ingestedAt:when,revision:digest(i),problem:null,links:[],
    approval:{mappingId:entityId,observationId:entityId,proposalId:entityId,reviewId:entityId},
    handoff: {signal_id:signalId,decision:'keep',schema_version:1,reason:'kept',analyst_version:'test',entity:null,
      signal:{signal_id:signalId,schema_version:1,source:'tokens_xyz',source_id:signalId,type:'news',priority:0,
        occurred_at:when,fetched_at:when,text:signalId,numbers:{},link:null,raw_ids:{},unusual_score:null,
        excerpt:null,raw_hash:null,created_at:when}},
  };
}
const ctx:Context = {
  entity:{id:entityId,slug:'wind',name:'Wind',type:'organization',summary:null},
  items:[], knowledge:{availability:'missing',reason:'no_eligible_facts',profile:null},
};
const story = JSON.stringify({decision:'story',title:'Opening',summary:'First description',reason:'first',readerValue:true,readerReason:'public'});
describe('frozen history plans',() => {
  it('requires explicit selection and confirmation and defaults to preview',() => {
    expect(parseCommand(['--all'])).toEqual({mode:'preview',all:true});
    expect(parseCommand(['--selection','input.json']).mode).toBe('preview');
    for (const bad of [[],['preview'],['apply','--plan','p'],['rollback','--batch','x'],['approve','--plan','p','--all']]) {
      expect(() => parseCommand(bad)).toThrow();
    }
    expect(() => checkSelection([])).toThrow();
    expect(() => checkSelection([report(1),report(1)])).toThrow();
  });
  it('orders ties by decision ID, includes only earlier accepted stories and freezes the exact output',async () => {
    const one = report(1), two = report(2), three = report(3,'2020-03-01T00:00:00Z');
    const contexts = new Map([one,two,three].map(row => [row.decisionId,ctx]));
    const run = async (rows:RawInput[]) => {
      const llm = vi.fn(async () => story)
        .mockResolvedValueOnce(story)
        .mockResolvedValueOnce(JSON.stringify({decision:'duplicate',duplicate_of:'plan:'+one.decisionId,reason:'same'}))
        .mockResolvedValueOnce(JSON.stringify({decision:'story',title:'Aftermath',summary:'Follow-up',reason:'distinct'}));
      const result = await planHistory(rows,cutoff,'selection','mock',contexts,{llm});
      expect(JSON.stringify(llm.mock.calls[0])).not.toContain('First description');
      expect(JSON.stringify(llm.mock.calls[1])).toContain('First description');
      return result;
    };
    const p = await run([three,two,one]);
    expect(p).toEqual(await run([one,two,three]));
    expect(p.manifest.units.map(x => x.action)).toEqual(['attach','duplicate','attach']);
    expect(p.manifest.units[1].group).toBe(p.manifest.units[0].group);
    expect(JSON.stringify(p)).not.toContain('raw_ids');
    p.manifest.units[2].story!.title = 'changed';
    expect(() => validatePlan(p)).toThrow('digest');
  });
  it('retains unresolved reports and existing links without model promotion',async () => {
    const rows = [report(1),report(2),report(3),report(4),report(5),report(6)];
    rows[0].problem = 'active_claim';
    rows[1].links.push({itemId:'existing',entityId:'different'});
    rows[2].handoff = {};
    rows[3].occurredAt = null;
    const llm = vi.fn().mockResolvedValueOnce('{"decision":"park","reason":"background"}')
      .mockResolvedValueOnce('{"decision":"story","reason":"dismiss","title":"x","summary":"y","readerValue":false,"readerReason":"rejected"}');
    const plan = await planHistory(rows,cutoff,'all','mock',new Map(rows.map(r => [r.decisionId,ctx])),{llm});
    expect(llm).toHaveBeenCalledTimes(2);
    expect(plan.manifest.totals).toEqual({unresolved:5,already_linked:1,attach:0,duplicate:0});
    expect(plan.manifest.units[1].reason).toBe('conflicting_target');
    await expect(planHistory([report(1)],cutoff,'all','mock',new Map(),{llm})).rejects.toThrow('Incomplete');
  });
  it('omits a late arrival from the context of an earlier cutoff',async () => {
    const first=report(1), second=report(2,'2020-02-01T00:00:00Z');
    first.ingestedAt='2020-03-01T00:00:00Z';
    (first.handoff as {signal:{created_at:string}}).signal.created_at=first.ingestedAt;
    const plan=await planHistory([second,first],cutoff,'all','mock',
      new Map([first,second].map(r=>[r.decisionId,ctx])),{llm:async()=>story});
    expect(plan.manifest.units[1].evidence?.recent).toEqual([]);
  });
});
