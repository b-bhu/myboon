import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settledSwapBalancesFromTransaction } from './swap-settle-balances';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BONK = 'DezXAZ8z7PnrnRJjz3fX6PHt3rgF4KX6KM6YrH6L7Y6';
const WALLET = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrVFZ4nK6Z8hV';

/** A confirmed transaction whose token rows are all owned by the wallet. */
function confirmedTransaction({
  solLamports,
  tokens,
  owner = WALLET,
}: {
  solLamports?: { before: number; after: number } | null;
  tokens: { mint: string; owner: string | null; before?: string; after?: string }[];
  owner?: string;
}) {
  return {
    transaction: { message: { accountKeys: [{ toBase58: () => WALLET }] } },
    meta: {
      preBalances: solLamports ? [solLamports.before] : null,
      postBalances: solLamports ? [solLamports.after] : null,
      preTokenBalances: tokens
        .filter((row) => row.before !== undefined)
        .map((row, index) => ({
          accountIndex: index,
          mint: row.mint,
          owner: row.owner,
          uiTokenAmount: { amount: row.before ?? '0' },
        })),
      postTokenBalances: tokens
        .filter((row) => row.after !== undefined)
        .map((row, index) => ({
          accountIndex: index,
          mint: row.mint,
          owner: row.owner,
          uiTokenAmount: { amount: row.after ?? '0' },
        })),
    },
  };
}

test('an SOL-to-SPL swap shows the wallet lamports and the token rows for both balances', () => {
  const settled = settledSwapBalancesFromTransaction(
    confirmedTransaction({
      solLamports: { before: 3_000_000_000, after: 2_000_000_000 },
      tokens: [
        { mint: USDC, owner: WALLET, before: '1000000000', after: '1150000000' },
        // Another wallet's account in the same transaction is not the wallet's balance.
        { mint: USDC, owner: '4Nd1mBQtrMJVYVf1f2CZWJH8j4tNblef9w1vqQKfNq7H', before: '5', after: '5000' },
      ],
    }),
    { inputMint: SOL, outputMint: USDC, walletAddress: WALLET },
  );
  assert.deepEqual(settled, {
    balances: { [SOL]: '2000000000', [USDC]: '1150000000' },
    receivedAtomic: '150000000',
  });
});

test('an SPL-to-SOL swap shows the token balance spent and the lamports received', () => {
  const settled = settledSwapBalancesFromTransaction(
    confirmedTransaction({
      solLamports: { before: 1_000_000_000, after: 3_100_000_000 },
      tokens: [{ mint: USDC, owner: WALLET, before: '1200000000', after: '1000000000' }],
    }),
    { inputMint: USDC, outputMint: SOL, walletAddress: WALLET },
  );
  // The chain's own view of received SOL is the lamport change after fees.
  assert.deepEqual(settled, {
    balances: { [USDC]: '1000000000', [SOL]: '3100000000' },
    receivedAtomic: '2100000000',
  });
});

test('an SPL pair reads both token accounts and a receive account new to the wallet', () => {
  const settled = settledSwapBalancesFromTransaction(
    confirmedTransaction({
      tokens: [
        { mint: USDC, owner: WALLET, before: '5000000', after: '0' },
        // The receive account was opened by this transaction: no pre-swap row exists.
        { mint: BONK, owner: WALLET, after: '1000000' },
      ],
    }),
    { inputMint: USDC, outputMint: BONK, walletAddress: WALLET },
  );
  assert.deepEqual(settled, {
    balances: { [USDC]: '0', [BONK]: '1000000' },
    receivedAtomic: '1000000',
  });
});

test('a receive token whose fees outweigh its rise never shows a negative received amount', () => {
  const settled = settledSwapBalancesFromTransaction(
    confirmedTransaction({
      solLamports: { before: 1_000_000_000, after: 999_500_000 },
      tokens: [{ mint: BONK, owner: WALLET, before: '1000', after: '0' }],
    }),
    { inputMint: BONK, outputMint: SOL, walletAddress: WALLET },
  );
  assert.deepEqual(settled, {
    balances: { [BONK]: '0', [SOL]: '999500000' },
    receivedAtomic: '0',
  });
});

test('a missing account for either swapped token fails the read', () => {
  // The receive token account is absent from the transaction's post rows.
  assert.equal(
    settledSwapBalancesFromTransaction(
      confirmedTransaction({
        solLamports: { before: 3_000_000_000, after: 2_000_000_000 },
        tokens: [{ mint: USDC, owner: WALLET, before: '1000000000', after: '1150000000' }],
      }),
      { inputMint: SOL, outputMint: BONK, walletAddress: WALLET },
    ),
    null,
  );
  // An SPL side whose rows carry no owner cannot be attributed to the wallet.
  assert.equal(
    settledSwapBalancesFromTransaction(
      confirmedTransaction({
        tokens: [{ mint: USDC, owner: null, before: '1000000000', after: '1150000000' }],
      }),
      { inputMint: USDC, outputMint: BONK, walletAddress: WALLET },
    ),
    null,
  );
  // Native SOL without the wallet among the account keys reads no lamports.
  assert.equal(
    settledSwapBalancesFromTransaction(
      {
        transaction: { message: { accountKeys: [{ toBase58: () => 'Other' }] } },
        meta: {
          preBalances: [3_000_000_000],
          postBalances: [2_000_000_000],
          preTokenBalances: null,
          postTokenBalances: null,
        },
      },
      { inputMint: SOL, outputMint: USDC, walletAddress: WALLET },
    ),
    null,
  );
  // A malformed token amount is not a balance to show.
  assert.equal(
    settledSwapBalancesFromTransaction(
      confirmedTransaction({
        tokens: [{ mint: BONK, owner: WALLET, before: '12.5', after: '500' }],
      }),
      { inputMint: USDC, outputMint: BONK, walletAddress: WALLET },
    ),
    null,
  );
});

test('a transaction with no meta at all fails the read', () => {
  assert.equal(settledSwapBalancesFromTransaction({}, { inputMint: SOL, outputMint: USDC, walletAddress: WALLET }), null);
});
