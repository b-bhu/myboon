/**
 * Tests for the connection sheet's option filtering.
 *
 * These lock the rule that an EVM requirement drops the external-wallet row and
 * nothing else, and that the rule is derived from the backend capability table
 * rather than a second hardcoded copy of the same fact.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { availableOptions, BACKEND_OPTIONS, signedOutEntryOptions, type ConnectOption } from './connect.options';
import { CHAIN_BACKENDS } from '@/features/chain/chain.contract';

describe('availableOptions', () => {
  it('offers external wallet, email and google on Solana', () => {
    assert.deepEqual(
      [...availableOptions('solana')].sort(),
      ['email', 'external_wallet', 'google'],
    );
  });

  it('drops only the external wallet row on EVM', () => {
    assert.deepEqual([...availableOptions('evm')].sort(), ['email', 'google']);
  });

  it('offers Privy as two auth methods on every chain', () => {
    for (const chain of ['solana', 'evm'] as const) {
      const options = availableOptions(chain);
      assert.ok(options.includes('email'), `${chain} should offer email`);
      assert.ok(options.includes('google'), `${chain} should offer google`);
    }
  });

  it('derives availability from CHAIN_BACKENDS rather than a hardcoded list', () => {
    // If MWA ever gained EVM support, the wallet row would appear on EVM with no
    // change to this module. That is the property the sheet relies on.
    for (const chain of ['solana', 'evm'] as const) {
      const expected = new Set(
        CHAIN_BACKENDS[chain].flatMap((backend) => [...BACKEND_OPTIONS[backend]]),
      );
      assert.deepEqual(new Set(availableOptions(chain)), expected);
    }
  });

  it('returns options in a stable order across calls', () => {
    assert.deepEqual(availableOptions('solana'), availableOptions('solana'));
    assert.deepEqual([...availableOptions('solana')], ['email', 'google', 'external_wallet']);
  });
});

describe('signedOutEntryOptions (#1079)', () => {
  it('the signed-out EVM entry adds the wallet row alongside email and Google', () => {
    // A Polymarket gate opens an 'evm' sheet with no session: Sign-In With
    // Solana can sign in there, so `external_wallet` joins the rows even
    // though CHAIN_BACKENDS.evm still has no external transport.
    assert.deepEqual([...signedOutEntryOptions('evm')], ['email', 'google', 'external_wallet']);
  });

  it('the signed-out Solana entry is the existing list — it already offered the row', () => {
    assert.deepEqual([...signedOutEntryOptions('solana')], ['email', 'google', 'external_wallet']);
    assert.deepEqual([...signedOutEntryOptions('solana')], [...availableOptions('solana')]);
  });

  it('is availableOptions plus the wallet row — no second hardcoded list', () => {
    for (const chain of ['solana', 'evm'] as const) {
      const expected = new Set<ConnectOption>(availableOptions(chain));
      expected.add('external_wallet');
      assert.deepEqual(new Set(signedOutEntryOptions(chain)), expected, chain);
    }
  });

  it('never mutates the backend-derived answer — signed-in sheets keep no wallet row on EVM', () => {
    assert.equal(availableOptions('evm').includes('external_wallet'), false);
  });
});
