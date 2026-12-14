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
