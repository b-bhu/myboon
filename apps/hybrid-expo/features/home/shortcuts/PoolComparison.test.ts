import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { tokens } from '@/theme/tokens';
import * as comparison from './pool-comparison';
import * as preferences from './preferences';
import type { ShortcutSection } from './types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const code = ts.transpileModule(readFileSync(new URL('./PoolComparison.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;

const reading = (venue: comparison.PoolVenue, liquidity: number, volume: number | null): comparison.PoolReading => ({
  venue, liquidity, volume, address: venue + '-tier-4', asOf: 1700000000000, feePct: 0.04,
});
const text = (node: ReactTestInstance) => node.findAllByType('Text' as never).map(n => n.children.join(''));

async function render() {
  const taps: string[] = [];
  const mocks: Record<string, unknown> = {
    react: React, '@expo/vector-icons/MaterialIcons': 'Chevron',
    'react-native': { Pressable: 'Button', Text: 'Text', View: 'View', StyleSheet: { create: (s: unknown) => s } },
    'react-native-svg': { __esModule: true, default: 'Svg', Defs: 'Defs', LinearGradient: 'Gradient', Rect: 'Rect', Stop: 'Stop' },
    'expo-router': { useRouter: () => ({ push: (route: { pathname: string; params: { poolAddress: string } }) =>
      taps.push(route.pathname + ':' + route.params.poolAddress) }) },
    '@/components/TokenIcon': { TokenIcon: 'Icon' },
    '../components/LauncherMark': { LauncherMark: 'Logo' },
    '@/theme': { tokens },
    './pool-comparison': comparison,
    './preferences': preferences,
  };
  const exports = {} as typeof import('./PoolComparison');
  runInNewContext(code, { exports, React, require: (id: string) => mocks[id] });
  const section = (sample: comparison.PoolReading): ShortcutSection => ({
    comparison: sample, retry: () => taps.push('retry:' + sample.venue), loading: false,
    render: () => null, defaults: [], options: [],
  });
  const sections = {
    meteora: section(reading('meteora', 20, 75)),
    orca: section(reading('orca', 60, 120)),
    raydium: section(reading('raydium', 40, 30)),
  };
  const screen = () => React.createElement(exports.PoolComparison, { sections, open: id => taps.push(id) });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(screen()); });
  const buttons = () => tree.root.findAllByType('Button' as never);
  const venues = () => buttons().filter(b => /Meteora|Orca|Raydium/.test(b.props.accessibilityLabel));
  const select = async (label: string) => {
    const tab = buttons().find(b => text(b).includes(label));
    assert.ok(tab);
    await act(async () => { tab.props.onPress(); });
    assert.equal(tab.props.accessibilityState.selected, true);
  };
  return {
    taps, sections, venues, select,
    update: () => act(async () => tree.update(screen())),
    close: () => act(async () => tree.unmount()),
  };
}

test('switches measurements without moving the venues and opens the displayed pool or the matching browser', async t => {
  const ui = await render();
  t.after(() => ui.close());
  const check = (amounts: string[]) => {
    const venues = ui.venues();
    assert.equal(venues.length, 3);
    ['Meteora', 'Orca', 'Raydium'].forEach((name, i) => {
      assert.ok(text(venues[i]).includes(name));
      assert.ok(text(venues[i]).includes(amounts[i]));
      assert.ok(venues[i].props.accessibilityLabel.includes(amounts[i]));
    });
  };
  check(['$20', '$60', '$40']);
  await ui.select('24h volume');
  check(['$75', '$120', '$30']);
  await ui.select('Volume / $1');
  check(['$3.75', '$2.00', '$0.75']);
  for (const venue of ui.venues()) venue.props.onPress();
  assert.deepEqual(ui.taps, ['/markets/meteora/[poolAddress]:meteora-tier-4', 'orca', 'raydium']);
  await ui.select('Liquidity');
  check(['$20', '$60', '$40']);
});

test('zero or missing liquidity cannot imply earnings, a real zero is visible and retry stays scoped', async t => {
  const ui = await render();
  t.after(() => ui.close());
  await ui.select('Volume / $1');
  ui.sections.meteora.comparison = reading('meteora', 0, 100);
  ui.sections.orca.comparison = undefined;
  ui.sections.raydium.comparison = reading('raydium', 50, 0);
  await ui.update();
  const [met, orca, ray] = ui.venues();
  for (const button of [met, orca]) {
    assert.match(button.props.accessibilityLabel, /unavailable/i);
    assert.ok(text(button).includes('—'));
  }
  assert.ok(text(ray).includes('$0.00'));
  orca.props.onPress();
  assert.deepEqual(ui.taps, ['retry:orca']);
  ui.sections.orca.loading = true;
  ui.sections.raydium.comparison = reading('raydium', 50, null);
  await ui.update();
  assert.equal(ui.venues()[1].props.disabled, true);
  assert.match(ui.venues()[2].props.accessibilityLabel, /unavailable/i);
});

test('an independent comparison pin preserves explicit opt-outs, unavailable old tiers and the launcher layout', () => {
  const { readPreferences, changePin, comparePools, initial, selection } = preferences;
  const saved = { id: 'meteora:old-tier', label: 'SOL / USDC' };
  const other = { id: 'meteora:other-tier', label: 'SOL / USDC' };
  const source = { options: [other], defaults: [] };
  const restore = (value: unknown) => readPreferences(JSON.stringify(value));
  assert.equal(comparePools(initial), true);
  assert.equal(comparePools(restore({ pins: { orca: [] } })), false);
  assert.equal(comparePools(restore({ pins: { meteora: [saved] } })), false);
  const legacy = restore({ list: true, pins: { meteora: [saved], orca: [], raydium: [] } });
  const enabled = restore({ ...legacy, comparePools: true });
  const edited = restore(changePin(enabled, 'meteora', source, other.id));
  assert.equal(comparePools(edited), true);
  assert.equal(selection(edited, 'meteora', source).unavailable, 1);
  assert.deepEqual(selection(edited, 'meteora', source).visible, [other.id]);
  const disabled = restore({ ...edited, comparePools: false });
  const reverted = restore(changePin(disabled, 'meteora', source, other.id));
  assert.equal(comparePools(reverted), false);
  assert.equal(reverted.list, true);
  assert.deepEqual(reverted.pins, legacy.pins);
});
