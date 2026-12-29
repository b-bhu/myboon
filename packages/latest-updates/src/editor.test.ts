import { describe, expect, it } from 'vitest';

import { askEditor, buildUserMessage, EDITOR_VERSION, parseModelReply, SYSTEM_PROMPT } from './editor.js';
import { bundle, item, passingCase, publishedLast } from './fixtures.js';

const WRITE = {
  decision: 'write', reason: 'new number', title: 'T', body: 'New facts in one body.',
  claims: [{ text: 'c', source_item_id: 'i1', source_signal_id: null }], priceWindowHours: 24, actionKinds: ['spot'],
};

describe('parseModelReply', () => {
  it('parses hold and skip', () => {
    expect(parseModelReply('{"decision":"hold","reason":"thin"}')).toEqual({ decision: 'hold', reason: 'thin' });
    expect(parseModelReply('{"decision":"SKIP","reason":"repeat"}')).toEqual({ decision: 'skip', reason: 'repeat' });
  });
  it('parses a write with optional presentation intent', () => {
    expect(parseModelReply(JSON.stringify(WRITE))).toEqual({ decision: 'write', reason: 'new number', draft: {
      title: 'T', body: 'New facts in one body.', claims: [{ text: 'c', source_item_id: 'i1', source_signal_id: null }],
      priceWindowHours: 24, priceWindowEndsAt: null, actionKinds: ['spot'],
    } });
  });
  it('drops malformed optional presentation intent while keeping the story', () => {
    expect(parseModelReply(JSON.stringify({ ...WRITE, priceWindowHours: '24', actionKinds: ['swap', 'bogus', 4] }))).toMatchObject({
      decision: 'write', draft: { body: 'New facts in one body.', priceWindowHours: null, actionKinds: ['swap'] },
    });
  });
  it.each([
    ['not json', 'no json at all'], ['unknown decision', '{"decision":"watch","reason":"x"}'], ['no reason', '{"decision":"hold"}'],
    ['write without body', JSON.stringify({ ...WRITE, body: '' })], ['write without title', JSON.stringify({ ...WRITE, title: null })],
    ['write without claims', JSON.stringify({ ...WRITE, claims: undefined })],
    ['claims not an array', JSON.stringify({ ...WRITE, claims: 'x' })], ['a claim without text', JSON.stringify({ ...WRITE, claims: [{ source_item_id: 'i' }] })],
  ])('throws on %s', (_name, raw) => expect(() => parseModelReply(raw)).toThrow());
});

describe('askEditor', () => {
  const b = passingCase().bundle;
  it('returns the decision', async () => expect(await askEditor(b, async () => '{"decision":"hold","reason":"thin"}')).toEqual({ kind: 'decision', model: { decision: 'hold', reason: 'thin' } }));
  it('keeps timeout, call failure and bad JSON as errors', async () => {
    const timeout = async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); };
    expect(await askEditor(b, timeout)).toEqual({ kind: 'error', code: 'timeout', message: 'model timed out' });
    expect(await askEditor(b, async () => { throw new Error('LLM HTTP 503: ' + 'x'.repeat(1000)); })).toMatchObject({ kind: 'error', code: 'llm_error' });
    expect(await askEditor(b, async () => 'sorry')).toMatchObject({ kind: 'error', code: 'bad_json' });
  });
  it('sends one system and one user message', async () => {
    let seen: Array<{ role: string; content: string }> = [];
    await askEditor(b, async (messages) => { seen = messages; return '{"decision":"hold","reason":"x"}'; });
    expect(seen.map((m) => m.role)).toEqual(['system', 'user']);
    expect(seen[0]!.content).toBe(SYSTEM_PROMPT);
  });
});

describe('the prompt and memory', () => {
  it('describes one body, optional intent, traceability and time checks without requiring a watch line', () => {
    expect(SYSTEM_PROMPT).toMatch(/HOLD IS THE DEFAULT/);
    expect(SYSTEM_PROMPT).toMatch(/one plain-text body/);
    expect(SYSTEM_PROMPT).toMatch(/priceWindowHours/);
    expect(SYSTEM_PROMPT).toMatch(/actionKinds/);
    expect(SYSTEM_PROMPT).toMatch(/Relative time words .* must be correct for NOW/);
    expect(SYSTEM_PROMPT).not.toMatch(/what_to_watch|three parts|how_we_got_here/);
    expect(EDITOR_VERSION).toBe('latest-updates-v4');
  });
  it('shows last publication memory as title and combined text', () => {
    const a = item({ title: 'New thing', summary: 'sum' });
    const e = item({ title: 'Earlier thing' });
    const last = publishedLast({ title: 'H', what_happened: 'Old background.', how_we_got_here: 'Earlier path.', what_to_watch: 'Fed date.' }, { id: 'u1', date: '2026-11-13T00:00:00Z' });
    const msg = buildUserMessage(bundle({ new_items: [a], prior_items: [e, a], last_update: last }));
    expect(msg).toContain('Earlier thing');
    expect(msg.match(new RegExp(`id: ${a.id}`, 'g'))).toHaveLength(1);
    expect(msg).toContain('LAST UPDATE (what we last published):\nid: u1\ndate: 2026-11-13T00:00:00Z\ntitle: H\ntext: H\n\nOld background.\n\nEarlier path.\n\nFed date.');
  });
  it('states the run clock in UTC and IST and preserves item timestamps', () => {
    const a = item({ title: 'New thing', occurred_at: '2026-11-17T03:00:00.000Z' });
    const msg = buildUserMessage(bundle({ new_items: [a], now: '2026-11-17T05:07:00.000Z' }));
    expect(msg).toContain('ist: 2026-11-17 10:37 IST (Asia/Kolkata), Tuesday');
    expect(msg).toContain('occurred_at: 2026-11-17T03:00:00.000Z');
  });
});

describe('optional notification copy', () => {
  const notification = { importance: 85, audience: 'followers', headline: WRITE.title, body: WRITE.body };
  it.each(['general', 'followers', 'none'])('keeps grounded copy for %s', audience => {
    const n = { ...notification, audience };
    expect(parseModelReply(JSON.stringify({ ...WRITE, notification: n }))).toMatchObject({ draft: { notification: n } });
  });
  it.each([{ importance: 0 }, { importance: 101 }, { importance: 9.5 }, { importance: '85' },
    { audience: 'all' }, { headline: 'Unsupported' }, { body: 'Unverified 100%' }, { body: '' }])(
    'drops invalid metadata %o without changing publication', invalid => {
      expect(parseModelReply(JSON.stringify({ ...WRITE, notification: { ...notification, ...invalid } })))
        .toEqual(parseModelReply(JSON.stringify(WRITE)));
    });
});

import { ITEM_EDITOR_VERSION, ITEM_SYSTEM_PROMPT, editAcceptedItem } from './editor.js';
import { itemOptions } from './checks.js';
import type { ItemBrief, ItemClaim, ItemEvidence } from './types.js';
import type { Llm } from './clients.js';

const hour = 3600000;
const at = Date.parse('2026-12-22T13:00Z');
const base = {
  entityId:'privacy-network',itemId:'rally',revision:'1',sourceId:'exchange-feed',provider:'exchange',
  reference:'exchange:sample',observedAt:at,publishedAt:at,availableAt:at,
};
const research: ItemEvidence = { ...base,kind:'history',id:'earlier',itemId:'research',sourceId:'research-note',
  provider:'publisher',reference:'publisher:note',observedAt:at-hour*2,publishedAt:at-hour*2,availableAt:at-hour*2,
  text:'Researchers released their findings earlier that morning.' };
const rally: ItemEvidence = { ...base,kind:'measurement',id:'return',instrument:'ZEC spot',
  metric:'change',value:12,unit:'%',period:'1h',from:at-hour,through:at };
function brief(): ItemBrief {
  return {
    item:{itemId:'rally',entityId:base.entityId,revision:'1',sourceIds:['exchange-feed'],eventAt:at,
      recordedAt:at,headline:'Zcash rallied',summary:'Trading picked up during the morning session.'},
    currentRevision:'1',cutoff:at,instruments:['ZEC spot'],evidence:[research,rally],
  };
}
function select(...sections:string[]):Llm {
  return async ([system,user])=>{
    expect(system.content).toBe(ITEM_SYSTEM_PROMPT);
    const {itemId,revision,options}=JSON.parse(user.content) as {itemId:string;revision:string;options:ItemClaim[]};
    const choices=options.flatMap((c,i)=>sections.includes(c.section)?[i]:[]);
    return JSON.stringify({itemId,revision,choices});
  };
}
describe('feed-item-v1 editor',()=>{
  it('keeps a measured move separate from earlier research and preserves all source bindings',async()=>{
    const b=brief();
    const result=await editAcceptedItem(b,select('headline','summary','context','uncertainty'));
    expect(ITEM_EDITOR_VERSION).toBe('feed-item-v1');
    expect(EDITOR_VERSION).toBe('latest-updates-v4');
    expect(result.kind).toBe('draft');
    if(result.kind!=='draft') return;
    const {draft}=result;
    expect(draft.summary).toContain('ZEC spot change (1h) was 12%.');
    expect(draft.context).toBe(research.text);
    expect(draft.interpretation).toBeUndefined();
    expect(draft.uncertainty).toContain('does not establish');
    expect(draft.whatToWatch).toBeUndefined();
    expect(draft.sourceIds).toEqual(['exchange-feed']);
    expect(draft.claims.map(c=>c.evidenceIds)).toEqual([['item:rally:1'],['item:rally:1'],['return'],['earlier'],['return']]);
    expect(draft).toMatchObject({itemId:'rally',entityId:base.entityId,revision:'1',eventAt:at,cutoff:at});
  });
  it('admits a later verified explanation only on a distinct revision and with the measurement',async()=>{
    const b=brief();
    b.cutoff+=hour;
    b.item.revision=b.currentRevision='2';
    b.evidence=[research,{...rally,revision:'2'},{...base,kind:'cause',id:'cause',revision:'2',
      availableAt:b.cutoff,publishedAt:b.cutoff,reference:'venue:record',measurementId:'return',
      explicitlyVerified:true,instrument:'ZEC spot',mechanism:'forced_exits'}];
    const result=await editAcceptedItem(b,select('headline','summary','interpretation'));
    expect(result.kind).toBe('draft');
    if(result.kind==='draft'){
      expect(result.draft.claims.at(-1)?.evidenceIds).toEqual(['cause','return']);
      expect(result.draft.cited.map(e=>e.id)).toEqual(['return','cause']);
      expect(result.draft.revision).toBe('2');
    }
    expect(itemOptions(brief()).some(c=>c.section==='interpretation')).toBe(false);
  });
  it('keeps conflicting evidence, excludes causal language and requires the dispute',async()=>{
    const b=brief();
    b.evidence.push({...base,id:'other',kind:'dispute',text:'The second venue reported a smaller move.'});
    expect((await editAcceptedItem(b,select('headline','summary'))).kind).toBe('fallback');
    const r=await editAcceptedItem(b,select('headline','summary','uncertainty'));
    expect(r).toMatchObject({kind:'draft',draft:{uncertainty:'The second venue reported a smaller move.'}});
  });
  it('compares only same-instrument, same-unit non-overlapping measurements',()=>{
    const b=brief();
    b.evidence.push({...rally,id:'prior',from:at-hour*2,through:at-hour,observedAt:at-hour,value:-3});
    const comparison=()=>itemOptions(b).find(c=>c.section==='interpretation');
    expect(comparison()?.evidenceIds).toEqual(['return','prior']);
    expect(comparison()?.text).toContain('-3%');
    for(const override of [{instrument:'ZEC perp'},{period:'24h'},{unit:'USD'},{provider:'elsewhere'}]){
      const copy=structuredClone(b);
      Object.assign(copy.evidence[2],override);
      expect(itemOptions(copy).some(c=>c.section==='interpretation')).toBe(false);
    }
  });
  it('rejects foreign context, later observations, wrong instruments, altered windows and stale inputs before generation',async()=>{
    for (const bad of [
      {...research,entityId:'another'}, {...research,observedAt:at}, {...rally,availableAt:at+1},
      {...rally,instrument:'ZEC perp'}, {...rally,period:'4h'}, {...rally,revision:'0'}, {...rally,value:NaN},
    ]) {
      const b=brief(); b.evidence=[bad];
      let called=false;
      expect(await editAcceptedItem(b,async()=>{called=true;return '{}';})).toMatchObject({kind:'fallback',original:b.item});
      expect(called).toBe(false);
    }
  });
  it('rejects invented numbers, extra output, unknown claims and a stale model answer',async()=>{
    const b=brief();
    const valid={itemId:'rally',revision:'1',choices:[0,1]};
    for(const answer of [{...valid,summary:'Buy now at 800 USD'}, {...valid,revision:'2'},
      {...valid,choices:[0,1,999]}, {...valid,choices:[0,1,1]}, {...valid,itemId:'elsewhere'}]) {
      expect(await editAcceptedItem(b,async()=>JSON.stringify(answer)))
        .toEqual({kind:'fallback',reason:'unsupported_claim',original:b.item});
    }
    expect((await editAcceptedItem(b,async()=>{b.currentRevision='2';return JSON.stringify(valid);})))
      .toMatchObject({kind:'fallback',reason:'stale_revision'});
  });
  it('preserves the original on model errors and never makes up an empty-evidence section',async()=>{
    const b=brief(); b.evidence=[];
    const r=await editAcceptedItem(b,select('headline','summary'));
    expect(r).toMatchObject({kind:'draft',draft:{summary:b.item.summary,cited:[]}});
    for(const [reason,call] of [
      ['timeout',async()=>new Promise<string>(()=>{})],['bad_json',async()=>'{'],
      ['llm_error',async()=>{throw Error('do not echo raw output');}],
    ] as const) expect(await editAcceptedItem(b,call,20)).toEqual({kind:'fallback',reason,original:b.item});
  });
});

it('does not promote old draft sections on an accepted input into new claims',async()=>{
  const b=brief();
  Object.assign(b.item,{interpretation:'A margin call caused it.',whatToWatch:'Buy immediately.'});
  const r=await editAcceptedItem(b,select('headline','summary'));
  expect(r.kind).toBe('draft');
  if (r.kind==='draft') {
    expect(r.draft.interpretation).toBeUndefined();
    expect(r.draft.whatToWatch).toBeUndefined();
  }
});
it('blocks malformed units, unsupported periods and unbound causal text',async()=>{
  for (const bad of [
    {...rally,unit:'USD. Buy now'}, {...rally,period:'48h'}, {...rally,period:'day'},
    {...base,id:'fact',kind:'fact',text:'The move resulted from a forced liquidation.'},
    {...base,id:'cause',kind:'cause',explicitlyVerified:true,measurementId:'return',instrument:'BTC perp',mechanism:'outage'},
    {...base,id:'cause',kind:'cause',explicitlyVerified:true,measurementId:'return',instrument:'ZEC spot',
      mechanism:'forced_exits',text:'Another asset rose 99%.'},
  ] as const) {
    const b=brief();
    b.evidence=bad.kind==='measurement'?[bad]:[rally,bad];
    expect((await editAcceptedItem(b,select('headline','summary','interpretation'))).kind).toBe('fallback');
  }
});
