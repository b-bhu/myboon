import assert from 'node:assert/strict';
import test from 'node:test';
import { coinIdentity, eligibleActionKinds, SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates';
import { resolveActions } from './takeAction.routes';
import { reviewedStoryAsset, storyActionContext, storyTargets } from './story-action';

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

test('Story actions use the selected registry binding and current chain access, never generic browsing', () => {
  const instrument = { provider: 'coingecko', market: 'spot', currency: 'USD', baseUnit: 'SOL', instrumentId: 'solana' } as const;
  const link = { role: 'primary', assetId: 'asset-1', symbol: 'SOL', name: 'Solana', type: 'crypto', instrument } as const;
  const bound = storyActionContext('solana', 'report-1', link, Date.now())!;
  const selected = reviewedStoryAsset(bound);
  assert.equal(selected?.mint, SOL_MINT);
  for (const invalid of [
    { ...link, symbol: 'WSOL' }, { ...link, instrument: { ...instrument, baseUnit: 'WSOL' } },
    { ...link, instrument: { ...instrument, instrumentId: 'wrapped-solana' } },
    { ...link, instrument: { ...instrument, network: 'other', contract: SOL_MINT } },
    { ...link, instrument: { ...instrument, network: 'solana', contract: SOL_POOL } },
  ]) assert.equal(reviewedStoryAsset(storyActionContext('solana', undefined, invalid, Date.now())), undefined);
  assert.equal(reviewedStoryAsset({ ...bound, link: { ...bound.link, assetId: 'another' } }), undefined);
  const question = { kind: 'prediction', label: 'Question?', id: 'question',
    conditionId: '0x' + 'a'.repeat(64), endDate: '2099-01-01T00:00:00Z' } as const;
  const perps = { kind: 'perps', label: 'SOL perpetual', symbol: 'SOL-PERP' } as const;
  const data = { actions: [perps, question], related: [], failed: [], partial: false };
  const all = { solana: true, polygon: true };
  assert.deepEqual(storyTargets(selected, data, { solana: false, polygon: false }), []);
  assert.deepEqual(storyTargets(selected, data, { ...all, polygon: false }).map(t => t.app), ['phoenix']);
  assert.deepEqual(storyTargets(undefined, data, all).map(t => t.route.params), [{ slug: 'question' }]);
  const specific = { ...question, outcome: 'YES' };
  for (const actions of [[], [specific], [question, question], [{ ...question, endDate: '2000-01-01' }],
    [{ ...question, conditionId: 'ambiguous' }], [perps, { ...perps, symbol: 'WSOL-PERP' }]]) {
    assert.deepEqual(storyTargets(selected, { ...data, actions }, all), []);
  }
});
