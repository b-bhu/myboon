import { afterEach, expect, it, vi } from 'vitest';
import { runLatestUpdates } from './entry.js';

vi.mock('./store.js', () => ({ createPool: () => ({ end: async () => {} }), createPgStore: () => ({}) }));
vi.mock('./runner.js', () => ({ runOnce: async () => ({ failed: 0 }) }));

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  [undefined, undefined, 'EDITORIAL_ASSETS_URL, EDITORIAL_ASSETS_TOKEN'],
  [' ', 'fixture-token', 'EDITORIAL_ASSETS_URL'],
  ['https://editorial.invalid', '', 'EDITORIAL_ASSETS_TOKEN'],
  ['https://editorial.invalid', 'fixture-token', null],
] as const)('warns once only for missing editorial keys and still runs (case %#)', async (url, token, missing) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  expect(await runLatestUpdates({
    LATEST_UPDATES_DATABASE_URL: 'fixture-db', OLLAMA_API_KEY: 'fixture-key',
    EDITORIAL_ASSETS_URL: url, EDITORIAL_ASSETS_TOKEN: token,
  })).toBe(0);
  expect(warn.mock.calls).toEqual(missing ? [[`latest-updates: publishing text only, missing ${missing}`]] : []);
});

it.each([false,true].flatMap(editor=>[false,true].flatMap(retire=>[false,true].flatMap(reads=>
  [false,true].map(singleWriter=>({editor,retire,reads,singleWriter}))))))(
  'keeps editor=$editor, retire=$retire, reads=$reads independent and respects singleWriter=$singleWriter',
  async ({editor,retire,reads,singleWriter})=>{
    vi.resetModules();
    const writes=vi.fn(async()=>({failed:0}));
    const legacy=vi.fn(async()=>({failed:0}));
    vi.doMock('./item-reports.js',()=>({itemReportOptions:()=>({}),runItemReports:writes}));
    vi.doMock('./runner.js',()=>({runOnce:legacy}));
    vi.spyOn(console,'warn').mockImplementation(()=>{});
    vi.spyOn(console,'log').mockImplementation(()=>{});
    try {
      const {runLatestUpdates}=await import('./entry.js');
      const code=await runLatestUpdates({LATEST_UPDATES_DATABASE_URL:'fixture-db',OLLAMA_API_KEY:'fixture-key',
        ENTITY_MANAGER_STORY_EDITOR:String(singleWriter),
        FEED_ITEM_EDITOR_ENABLED:String(editor),LATEST_UPDATES_RETIRE_WRITES:String(retire),STORY_ITEM_EDITIONS:String(reads)});
      expect(code).toBe(0);
      expect(legacy).toHaveBeenCalledTimes(retire?0:1);
      expect(writes).toHaveBeenCalledTimes(editor && !singleWriter?1:0);
    } finally {
      vi.doUnmock('./item-reports.js'); vi.doUnmock('./runner.js');
    }
  },
);

it('can retire Latest without loading credentials when Entity Manager owns Stories', async () => {
  expect(await runLatestUpdates({ ENTITY_MANAGER_STORY_EDITOR: 'true', FEED_ITEM_EDITOR_ENABLED: 'true',
    LATEST_UPDATES_RETIRE_WRITES: 'true' })).toBe(0);
});
