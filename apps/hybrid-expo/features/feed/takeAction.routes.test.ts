import assert from 'node:assert/strict';
import test from 'node:test';
import { coinIdentity, eligibleActionKinds, SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates';
import { resolveActions } from './takeAction.routes';

function asset(key: string) {
  return { ...coinIdentity(key)!, actions: eligibleActionKinds(key), chart: null };
}

test('Phoenix requires a reviewed identity and matching active contract without side or mixed identifiers', () => {
  const action = { kind: 'perps' as const, label: 'Bitcoin perpetual', symbol: 'BTC-PERP' };
  const bitcoin = asset('bitcoin');
  assert.deepEqual(resolveActions(bitcoin, [action]), [
    { label: action.label, route: { pathname: '/markets/phoenix/[symbol]', params: { symbol: 'BTC-PERP' } } },
  ]);
  assert.deepEqual(resolveActions(undefined, [action]), []);
  assert.deepEqual(resolveActions({ ...bitcoin, assetKey: 'wrapped-bitcoin' }, [action]), []);
  assert.deepEqual(resolveActions({ ...bitcoin, actions: [] }, [action]), []);
  assert.deepEqual(resolveActions(bitcoin, [{ ...action, mint: SOL_MINT }, { ...action, symbol: 'ETH-PERP' }]), []);
});

test('a pool needs three distinct Solana addresses and a question cannot carry asset identifiers', () => {
  const pool = { kind: 'pool' as const, label: 'Pool', mint: SOL_MINT, id: SOL_POOL,
    pairMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' };
  const question = { kind: 'prediction' as const, label: 'Question?', id: 'question', conditionId: '0x' + 'a'.repeat(64),
    endDate: '2099-01-01T00:00:00Z' };
  assert.deepEqual(resolveActions(asset('solana'), [
    { ...pool, id: SOL_MINT }, { ...pool, id: pool.pairMint }, { ...pool, pairMint: 'a'.repeat(32) },
    { ...question, mint: SOL_MINT }, { ...question, symbol: 'SOL' }, { ...question, endDate: '2000-01-01' },
  ]), []);
  assert.deepEqual(resolveActions(undefined, [question])[0]?.route.params, { slug: question.id });
});
