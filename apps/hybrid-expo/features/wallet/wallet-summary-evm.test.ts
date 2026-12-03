/**
 * Unit tests for summaryEvmAddress (issue #1005).
 *
 * The wallet summary's `evm` must be the Polymarket deposit (trading) wallet,
 * never the owner address: a real address goes through (trimmed), anything
 * unresolved — null, undefined, empty, blank — is null, which the callers
 * send as no `evm` so the server answers Polymarket `not_connected`.
 *
 * Run: cd apps/hybrid-expo && npx tsx --test features/wallet/wallet-summary-evm.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { summaryEvmAddress } from './wallet-summary-evm';

describe('summaryEvmAddress', () => {
  it('returns a real trading address trimmed', () => {
    assert.equal(summaryEvmAddress('0xabc123'), '0xabc123');
    assert.equal(summaryEvmAddress(' 0xabc123 '), '0xabc123');
  });

  it('returns null for null, undefined, empty and blank input', () => {
    assert.equal(summaryEvmAddress(null), null);
    assert.equal(summaryEvmAddress(undefined), null);
    assert.equal(summaryEvmAddress(''), null);
    assert.equal(summaryEvmAddress('   '), null);
  });
});
