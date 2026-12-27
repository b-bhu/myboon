/**
 * Deposit address and owner-bound chain balance (#1005, #1544).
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
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import { findFundedDormantChains, observeChains } from './dormantBalance';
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

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);
const D1 = '0x' + 'c'.repeat(40);
const D2 = '0x' + 'd'.repeat(40);
const D3 = '0x' + 'e'.repeat(40);

function client(signer: string, wallet: string, walletType = 3) {
  return { account: { signer, wallet, walletType } };
}

type Client = ReturnType<typeof client>;
type Props = { owner: string | null; deposit: string | null; sdk: Client | null };
type Pending = { sdk: Client; resolve: (cash: { balance: number } | null) => void; reject: () => void };
type Commit = { balance: number | null; warnings: ReturnType<typeof findFundedDormantChains> };

// Keep the hook mounted across transitions. A settled snapshot would miss the
// first commit, where the old balance used to reach both the row and warning.
function mountProbe() {
  const pending: Pending[] = [];
  const commits: Commit[] = [];
  const source = ts.transpileModule(
    readFileSync(new URL('./useEvmBalance.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText;
  const exports = {} as {
    useEvmBalance: (owner: string | null, sdk: Client | null, deposit: string | null) =>
      { balanceUsd: number | null; refresh: () => void };
  };
  const mocks: Record<string, unknown> = {
    react: React,
    '@/features/polymarket/polymarket.api': {
      fetchClobBalance: (sdk: Client) => new Promise<{ balance: number } | null>((resolve, reject) => {
        pending.push({ sdk, resolve, reject });
      }),
    },
    '@/features/polymarket/polymarket.client': { getActivePolymarketClient: () => client(A, D1) },
  };
  runInNewContext(source, { exports, require: (name: string) => mocks[name] });

  let root: ReactTestRenderer | undefined;
  let refresh: () => void;
  function Probe({ owner, deposit, sdk }: Props) {
    const result = exports.useEvmBalance(owner, sdk, deposit);
    const warnings = findFundedDormantChains(observeChains({
      activation: { solana: true, evm: false },
      provisioned: { solana: true, evm: !!owner },
      addresses: { solana: null, evm: owner },
      balancesUsd: { solana: null, evm: result.balanceUsd },
    }));
    React.useLayoutEffect(() => {
      refresh = result.refresh;
      commits.push({ balance: result.balanceUsd, warnings });
    });
    return null;
  }
  return {
    pending,
    async render(owner: string | null, sdk: Client | null, deposit: string | null) {
      await act(async () => {
        const element = React.createElement(Probe, { owner, deposit, sdk });
        if (root) root.update(element);
        else root = create(element);
      });
    },
    async refresh() { await act(async () => refresh()); },
    async close() { await act(async () => root?.unmount()); },
    expect(balance: number | null, calls: number, owner?: string) {
      assert.equal(pending.length, calls);
      assert.ok(commits.length > 0);
      for (const commit of commits.splice(0)) {
        assert.deepEqual(commit, {
          balance,
          warnings: balance ? [{ chain: 'evm', address: owner, balanceUsd: balance }] : [],
        });
      }
    },
  };
}

describe('useEvmBalance', () => {
  it('withdraws the row and dormant warning on the first owner, deposit and client change', async (t) => {
    const p = mountProbe();
    t.after(p.close);
    const first = client(A, D1);
    await p.render(A, first, D1);
    p.expect(null, 1);
    assert.equal(p.pending[0].sdk, first);
    await act(async () => p.pending[0].resolve({ balance: 42 }));
    p.expect(42, 1, A);
    const second = client(B, D2);
    await p.render(B, second, D2);
    p.expect(null, 2);
    await act(async () => p.pending[1].resolve({ balance: 12 }));
    p.expect(12, 2, B);
    const third = client(B, D3);
    await p.render(B, third, D3);
    p.expect(null, 3);
    await act(async () => p.pending[2].resolve({ balance: 1.234567 }));
    p.expect(1.234567, 3, B);
    await p.render(B, client(B, D3), D3);
    p.expect(null, 4);
    await act(async () => p.pending[3].resolve({ balance: 0 }));
    p.expect(0, 4);
  });

  it('never borrows the global client or reads an unresolved or mismatched binding', async (t) => {
    const p = mountProbe();
    t.after(p.close);
    const sdk = client(A, D1);
    for (const [owner, explicit, deposit] of [
      [A, null, D1], [null, sdk, D1], [' ', sdk, D1],
      [A, sdk, null], [A, sdk, ' '], [A, sdk, A], [A, sdk, D2],
      [A, client(B, D1), D1], [A, client(A, D1, 2), D1], [A, client(A, A), A],
    ] as const) {
      await p.render(owner, explicit, deposit);
      p.expect(null, 0);
    }
    await p.render(A, sdk, D1);
    p.expect(null, 1);
    await act(async () => p.pending[0].resolve({ balance: 42 }));
    p.expect(42, 1, A);
    await p.render(A, sdk, null);
    p.expect(null, 1);
    await p.render(A, sdk, D1);
    p.expect(null, 2);
    const next = client(B, D2);
    await p.render(B, next, D2);
    p.expect(null, 3);
    await act(async () => p.pending[2].resolve({ balance: 12 }));
    p.expect(12, 3, B);
    await act(async () => p.pending[1].resolve({ balance: 42 }));
    await p.render(B, next, D2);
    p.expect(12, 3, B);
  });

  it('keeps equivalent renders stable and ignores retired reads after returning to the same binding', async (t) => {
    const p = mountProbe();
    t.after(p.close);
    const sdk = client(' ' + A.toUpperCase(), D1.toUpperCase() + ' ');
    await p.render(A, sdk, D1);
    p.expect(null, 1);
    await p.render(null, null, null);
    p.expect(null, 1);
    await p.render(A, sdk, D1);
    p.expect(null, 2);
    await p.refresh();
    p.expect(null, 3);
    await act(async () => p.pending[2].resolve({ balance: 2 }));
    p.expect(2, 3, A);
    await act(async () => p.pending[0].resolve({ balance: 42 }));
    await act(async () => p.pending[1].reject());
    const owner = ' ' + A.toUpperCase();
    await p.render(owner, sdk, D1.toUpperCase() + ' ');
    p.expect(2, 3, owner);
    await p.render(A, sdk, D1);
    p.expect(2, 3, A);
    await p.refresh();
    p.expect(null, 4);
    await act(async () => p.pending[3].reject());
    await p.render(A, sdk, D1);
    p.expect(null, 4);
    await p.refresh();
    p.expect(null, 5);
    await act(async () => p.pending[4].resolve(null));
    await p.render(A, sdk, D1);
    p.expect(null, 5);
    await p.refresh();
    p.expect(null, 6);
    await act(async () => p.pending[5].resolve({ balance: 3 }));
    p.expect(3, 6, A);
  });
});
