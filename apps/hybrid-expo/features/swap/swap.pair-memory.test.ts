import assert from 'node:assert/strict';
import test from 'node:test';
import { createSwapPairMemory } from './swap.pair-memory';
import { createMemorySwapPendingStorage } from './swap.pending';
import type { SwapToken } from './swap.types';

const sol: SwapToken = { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana', decimals: 9 };
const usdc: SwapToken = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', decimals: 6, logoURI: 'https://api.example/icon/usdc' };
const bonk: SwapToken = { address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', name: 'Bonk', decimals: 5 };

test('a wallet gets its own last pair back, and other wallets are not affected', async () => {
  const memory = createSwapPairMemory(createMemorySwapPendingStorage());
  assert.equal(await memory.load('wallet-a'), null);
  await memory.save('wallet-a', { input: usdc, output: bonk });
  await memory.save('wallet-b', { input: sol, output: usdc });
  assert.deepEqual(await memory.load('wallet-a'), { input: usdc, output: bonk });
  assert.deepEqual(await memory.load('wallet-b'), { input: sol, output: usdc });
  await memory.save('wallet-a', { input: bonk, output: sol });
  assert.deepEqual(await memory.load('wallet-a'), { input: bonk, output: sol });
  assert.deepEqual(await memory.load('wallet-b'), { input: sol, output: usdc });
});

test('unreadable or broken storage is "no pair yet" and never throws', async () => {
  const broken = { getItem: async () => { throw new Error('read'); }, setItem: async () => { throw new Error('write'); } };
  const memory = createSwapPairMemory(broken);
  assert.equal(await memory.load('w'), null);
  await memory.save('w', { input: sol, output: usdc });
  const garbage = createSwapPairMemory({ getItem: async () => '{"w":{"input":{"address":1},"output":null}}', setItem: async () => {} });
  assert.equal(await garbage.load('w'), null);
  const notJson = createSwapPairMemory({ getItem: async () => 'nope', setItem: async () => {} });
  assert.equal(await notJson.load('w'), null);
});
