import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPickerView } from './swap.picker';
import type { SwapToken } from './swap.types';

const token = (symbol: string, name = symbol, address = `mint-${symbol}`): SwapToken => ({ address, symbol, name, decimals: 6 });
const held = [token('SOL', 'Solana'), token('JUP', 'Jupiter')];
const popular = [token('SOL', 'Solana'), token('USDC', 'USD Coin'), token('BONK', 'Bonk')];
const titles = (view: ReturnType<typeof buildPickerView>) => view.sections.map((section) => section.title);
const symbols = (view: ReturnType<typeof buildPickerView>) => view.sections.map((section) => section.tokens.map((entry) => entry.symbol));

test('empty box: your tokens first, then popular without the ones already shown', () => {
  const view = buildPickerView({ query: '', held, remote: popular, remoteFor: '' });
  assert.deepEqual(titles(view), ['Your tokens', 'Popular']);
  assert.deepEqual(symbols(view), [['SOL', 'JUP'], ['USDC', 'BONK']]);
  assert.equal(view.none, false);
});

test('typing filters held tokens at once, by symbol, name or mint, before the remote search answers', () => {
  const bySymbol = buildPickerView({ query: 'ju', held, remote: popular, remoteFor: '' });
  assert.deepEqual(symbols(bySymbol)[0], ['JUP']);
  assert.equal(bySymbol.answered, false);
  assert.deepEqual(symbols(buildPickerView({ query: 'solana', held, remote: [], remoteFor: '' }))[0], ['SOL']);
  assert.deepEqual(symbols(buildPickerView({ query: 'mint-JUP', held, remote: [], remoteFor: '' }))[0], ['JUP']);
});

test('older remote rows stay under the held matches until the new answer arrives', () => {
  const view = buildPickerView({ query: 'bon', held, remote: popular, remoteFor: '' });
  assert.deepEqual(titles(view), ['More tokens']);
  assert.deepEqual(symbols(view)[0], ['SOL', 'USDC', 'BONK']); // the old rows, unchanged; SOL is held but does not match "bon"
  const answered = buildPickerView({ query: 'bon', held, remote: [token('BONK', 'Bonk')], remoteFor: 'bon' });
  assert.deepEqual(symbols(answered), [['BONK']]);
  assert.equal(answered.answered, true);
});

test('a token is never listed twice', () => {
  const view = buildPickerView({ query: 'sol', held, remote: [token('SOL', 'Solana'), token('SOLX', 'Sol X')], remoteFor: 'sol' });
  assert.deepEqual(symbols(view), [['SOL'], ['SOLX']]);
});

test('"No tokens found" only after the remote search answered and nothing matches', () => {
  assert.equal(buildPickerView({ query: 'zzz', held, remote: [], remoteFor: '' }).none, false);
  assert.equal(buildPickerView({ query: 'zzz', held, remote: [], remoteFor: 'zz' }).none, false);
  assert.equal(buildPickerView({ query: 'zzz', held, remote: [], remoteFor: 'zzz' }).none, true);
  assert.equal(buildPickerView({ query: 'jup', held, remote: [], remoteFor: 'jup' }).none, false); // a held match is a result
  assert.equal(buildPickerView({ query: '  zzz ', held, remote: [], remoteFor: 'zzz' }).none, true);
});
