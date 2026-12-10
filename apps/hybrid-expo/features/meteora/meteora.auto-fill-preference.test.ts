/**
 * meteora.auto-fill-preference tests (#1149): the remembered Auto-Fill choice
 * of the Create position sheet. AsyncStorage is stubbed in `require.cache`
 * before the module loads, the same way portfolio-view.test.ts does it, so
 * the acceptance scenarios get a backing store with read/write failure
 * switches and no phone in the loop.
 *
 * Run: pnpm exec tsx --test features/meteora/meteora.auto-fill-preference.test.ts
 */

import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

/** Backing store, deliberately *outside* the module cache. */
const disk = new Map<string, string>();

let failNextRead = false;
let failNextWrite = false;

const asyncStorageId = require.resolve('@react-native-async-storage/async-storage');
require.cache[asyncStorageId] = {
  id: asyncStorageId,
  filename: asyncStorageId,
  loaded: true,
  exports: {
    __esModule: true,
    default: {
      getItem: async (key: string) => {
        if (failNextRead) {
          failNextRead = false;
          throw new Error('simulated storage read failure');
        }
        return disk.get(key) ?? null;
      },
      setItem: async (key: string, value: string) => {
        if (failNextWrite) {
          failNextWrite = false;
          throw new Error('simulated storage write failure');
        }
        disk.set(key, value);
      },
    },
  } as never,
} as never;

type PreferenceModule = typeof import('@/features/meteora/meteora.auto-fill-preference');

const MODULE_PATH = require.resolve('@/features/meteora/meteora.auto-fill-preference');

/** Reload the module so every case starts from a fresh phone. */
function loadPreferenceModule(): PreferenceModule {
  delete require.cache[MODULE_PATH];
  return require(MODULE_PATH) as PreferenceModule;
}

beforeEach(() => {
  disk.clear();
  failNextRead = false;
  failNextWrite = false;
});

describe('meteora.auto-fill-preference', () => {
  const KEY = 'meteora.createPosition.autoFill';

  it('stores the choice under the one create-position key', () => {
    const mod = loadPreferenceModule();
    assert.equal(mod.METEORA_AUTO_FILL_PREFERENCE_KEY, KEY);
  });

  it('the very first open is Auto-Fill on (decided 10 Dec 2026)', async () => {
    const mod = loadPreferenceModule();
    assert.equal(mod.meteoraAutoFillPreference(), true);
    assert.equal(await mod.loadMeteoraAutoFillPreference(), true);
    assert.equal(await mod.loadMeteoraAutoFillPreference(), true);
    assert.equal(mod.meteoraAutoFillPreference(), true);
  });

  it('a saved "off" is read back when the sheet reopens', async () => {
    const mod = loadPreferenceModule();
    await mod.saveMeteoraAutoFillPreference(false);
    assert.equal(disk.get(KEY), 'false');
    const reloaded = loadPreferenceModule();
    assert.equal(await reloaded.loadMeteoraAutoFillPreference(), false);
    assert.equal(reloaded.meteoraAutoFillPreference(), false);
    // And back on.
    await reloaded.saveMeteoraAutoFillPreference(true);
    const again = loadPreferenceModule();
    assert.equal(await again.loadMeteoraAutoFillPreference(), true);
  });

  it('a corrupt payload falls back to on', async () => {
    disk.set(KEY, 'not-a-flag');
    const mod = loadPreferenceModule();
    assert.equal(await mod.loadMeteoraAutoFillPreference(), true);
  });

  it('a storage read failure falls back to on and never blocks the sheet', async () => {
    const mod = loadPreferenceModule();
    await mod.saveMeteoraAutoFillPreference(false);
    failNextRead = true;
    const reloaded = loadPreferenceModule();
    assert.equal(await reloaded.loadMeteoraAutoFillPreference(), true);
    assert.equal(reloaded.meteoraAutoFillPreference(), true);
  });

  it('a failed write keeps the in-memory choice and does not throw', async () => {
    const mod = loadPreferenceModule();
    failNextWrite = true;
    await mod.saveMeteoraAutoFillPreference(false);
    assert.equal(mod.meteoraAutoFillPreference(), false);
    assert.equal(disk.get(KEY), undefined);
    // The failure is swallowed; the next toggle rewrites the choice.
    await mod.saveMeteoraAutoFillPreference(true);
    assert.equal(disk.get(KEY), 'true');
  });
});
