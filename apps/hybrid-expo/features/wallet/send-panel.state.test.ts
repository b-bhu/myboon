import assert from 'node:assert/strict';
import test from 'node:test';
import { walletSummaryFixture } from '@myboon/shared/wallet-summary';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import {
  SEND_CHECKING_STRIP,
  SEND_USDC_MINT,
  balanceText,
  rentLineText,
  sendAmountAtomic,
  sendInputsLocked,
  sendAmountLabel,
  sendOffReason,
  sendSliderCopy,
  chipAmountText,
  pickSendBalance,
  sanitizeAmountText,
  sendBalanceAfter,
  spotUsdcAtomic,
} from './send-panel.state';

// The USDC row: `balance` is in token units. The dollar value is priced at
// 0.9999, so a test that read `valueUsd` would get a different number.
function summaryWithUsdc(balance: number | null): WalletSummary {
  const base = structuredClone(walletSummaryFixture) as WalletSummary;
  base.apps.spot = {
    status: 'ok',
    valueUsd: 500,
    summary: {
      tokenCount: 1,
      tokens: [
        {
          mint: SEND_USDC_MINT,
          symbol: 'USDC',
          iconUrl: null,
          balance,
          priceUsd: 0.9999,
          valueUsd: balance === null ? null : balance * 0.9999,
        },
      ],
    },
  };
  return base;
}

// Issue #822: chip amounts for a 250.5 USDC balance.
test('send chips: 25 / 50 / 75 / Max of the Spot USDC balance', () => {
  const atomic = spotUsdcAtomic(summaryWithUsdc(250.5));
  assert.equal(atomic, '250500000');
  assert.equal(chipAmountText(atomic!, 25), '62.625');
  assert.equal(chipAmountText(atomic!, 50), '125.25');
  assert.equal(chipAmountText(atomic!, 75), '187.875');
  // Max is the full balance.
  assert.equal(chipAmountText(atomic!, 100), '250.5');
  assert.equal(balanceText(atomic!), '250.5');
});

test('send chips: no Spot USDC means no balance (chips disabled)', () => {
  assert.equal(spotUsdcAtomic(null), null);
  assert.equal(spotUsdcAtomic(summaryWithUsdc(null)), null);

  const unavailable = summaryWithUsdc(10);
  unavailable.apps.spot = { status: 'unavailable', valueUsd: null, summary: null, error: 'down' };
  assert.equal(spotUsdcAtomic(unavailable), null);

  const notConnected = summaryWithUsdc(10);
  notConnected.apps.spot = { status: 'not_connected', valueUsd: null, summary: null };
  assert.equal(spotUsdcAtomic(notConnected), null);

  // A USDC row with no `balance` is unknown, even when a value is there.
  const noBalance = summaryWithUsdc(null);
  noBalance.apps.spot.summary!.tokens[0].valueUsd = 10;
  assert.equal(spotUsdcAtomic(noBalance), null);

  // Spot answers but holds no USDC: the balance is 0, not unknown.
  const noUsdc = summaryWithUsdc(10);
  noUsdc.apps.spot.summary!.tokens = [];
  assert.equal(spotUsdcAtomic(noUsdc), '0');
});

// Issue #1120: the balance is the token balance, never the dollar value.
test('send balance: token units at 0.9999 are not dollars', () => {
  const atomic = spotUsdcAtomic(summaryWithUsdc(7.2795));
  assert.equal(atomic, '7279500');
  assert.equal(chipAmountText(atomic!, 100), '7.2795');
  assert.equal(chipAmountText(atomic!, 50), '3.63975');
  // Floored to 6 decimals, with no float error on the way.
  assert.equal(spotUsdcAtomic(summaryWithUsdc(0.0000019)), '1');
  assert.equal(spotUsdcAtomic(summaryWithUsdc(0.1)), '100000');
});

// Issue #1120: why the slider is off, for the big line.
test('send off reason: wallet, address and amount, then the balance rules', () => {
  const base = { hasWallet: true, hasAddress: true, amountAtomic: '12500000', balanceAtomic: '20000000', loading: false };
  assert.equal(sendOffReason({ ...base, hasWallet: false }), 'no-wallet');
  assert.equal(sendOffReason({ ...base, hasAddress: false }), 'incomplete');
  assert.equal(sendOffReason({ ...base, amountAtomic: null }), 'incomplete');
  assert.equal(sendOffReason({ ...base, amountAtomic: '25000000' }), 'over-balance');
  assert.equal(sendOffReason({ ...base, amountAtomic: '1', balanceAtomic: '0' }), 'over-balance');
  assert.equal(sendOffReason({ ...base, balanceAtomic: null }), 'balance-unknown');
  // While the summary is still loading, the balance reads as "enter" copy.
  assert.equal(sendOffReason({ ...base, balanceAtomic: null, loading: true }), 'incomplete');
});

test('send slider copy: each off reason, and the default', () => {
  const base = { stage: 'idle' as const, ready: false, amount: '12.5', address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' };
  assert.equal(sendSliderCopy({ ...base, offReason: 'no-wallet' }).strong, 'Connect a Solana wallet');
  assert.equal(sendSliderCopy({ ...base, offReason: 'over-balance' }).strong, 'Not enough USDC');
  assert.equal(sendSliderCopy({ ...base, offReason: 'balance-unknown' }).strong, 'Balance unavailable');
  assert.equal(sendSliderCopy({ ...base, offReason: 'incomplete' }).strong, 'Enter an address and amount');
  assert.equal(sendSliderCopy(base).strong, 'Enter an address and amount');
  assert.equal(sendSliderCopy({ ...base, offReason: 'over-balance' }).small, 'Swipe to send');
});

// Issue #1132: the balance after a confirmed send is the balance minus the amount, never below 0.
test('send balance after a send: subtract, floor at 0', () => {
  assert.equal(sendBalanceAfter('7279500', '2000000'), '5279500');
  assert.equal(sendBalanceAfter('7279500', '7279500'), '0');
  assert.equal(sendBalanceAfter('1000000', '2000000'), '0');
});

// Issue #1132: the old cached balance is ignored, a different one wins, no local figure falls back to the summary.
test('send balance pick: old cached balance ignored, different balance wins, no local figure uses the summary', () => {
  const stale = ['7279500'];
  const local = '5279500';
  // The server's old cached answer (same as before the send) keeps the local figure.
  assert.equal(pickSendBalance({ localAtomic: local, staleAtomics: stale, latestAtomic: '7279500' }), local);
  // A failed refetch or no new answer keeps the local figure.
  assert.equal(pickSendBalance({ localAtomic: local, staleAtomics: stale, latestAtomic: null }), local);
  // A balance different from before the send replaces the local figure.
  assert.equal(pickSendBalance({ localAtomic: local, staleAtomics: stale, latestAtomic: '5279500' }), '5279500');
  // No local figure: the summary balance, or unknown.
  assert.equal(pickSendBalance({ localAtomic: null, staleAtomics: stale, latestAtomic: '3000000' }), '3000000');
  assert.equal(pickSendBalance({ localAtomic: null, staleAtomics: stale, latestAtomic: null }), null);
});

// Issue #1132: two confirmed sends within 15 seconds. The server may keep answering the balance from before the first send.
test('send balance pick: two sends, the old balance stays ignored, the true new balance wins', () => {
  // B0 = 7279500 before send 1 (2 USDC); L1 = 5279500 after send 1; send 2 is 1 USDC, so L2 = 4279500.
  const stale = ['7279500', '5279500'];
  const local = '4279500';
  // The cache still answers B0: ignored, the local figure stays.
  assert.equal(pickSendBalance({ localAtomic: local, staleAtomics: stale, latestAtomic: '7279500' }), local);
  // The cache answers L1 (the balance before send 2): also a known-stale value, ignored.
  assert.equal(pickSendBalance({ localAtomic: local, staleAtomics: stale, latestAtomic: '5279500' }), local);
  // The server answers the true new balance: it wins.
  assert.equal(pickSendBalance({ localAtomic: local, staleAtomics: stale, latestAtomic: '4279500' }), '4279500');
});

test('send amount text: digits and one point, six decimals at most', () => {
  // A second point ends the number (shared rule with Swap): no invented digits.
  assert.equal(sanitizeAmountText('12a.5.5'), '12.5');
  assert.equal(sanitizeAmountText('1,5'), '1.5');
  assert.equal(sanitizeAmountText('0.1234567'), '0.123456');
  assert.equal(sanitizeAmountText(''), '');
});

// Issue #825: slider copy for every state, wording from the frames.
test('send slider copy: off, ready, pending, done, failed', () => {
  const base = { ready: true, amount: '12.5', address: '7xKXtgAbcdefghijkmnopqrstuvwxyz123TZRuJosgAsU' };
  assert.deepEqual(sendSliderCopy({ ...base, ready: false, stage: 'idle' }), {
    small: 'Swipe to send',
    strong: 'Enter an address and amount',
  });
  assert.deepEqual(sendSliderCopy({ ...base, stage: 'idle' }), {
    small: 'Swipe to send',
    strong: '12.5 USDC to 7xKX…gAsU',
  });
  assert.deepEqual(sendSliderCopy({ ...base, stage: 'pending' }), { small: 'Step 1 of 1', strong: 'Sending...' });
  assert.deepEqual(sendSliderCopy({ ...base, stage: 'done', tookSeconds: 2 }), {
    small: 'Done · ~$0.001 fees · took 2s',
    strong: 'Sent · 12.5 USDC',
  });
  assert.deepEqual(sendSliderCopy({ ...base, stage: 'failed' }), {
    small: 'Send failed · money is safe',
    strong: 'Slide to retry',
  });
});

test('send helpers: amount to atomic, rent line', () => {
  assert.equal(sendAmountAtomic('12.5'), '12500000');
  assert.equal(sendAmountAtomic(''), null);
  assert.equal(sendAmountAtomic('0'), null);
  assert.equal(sendAmountLabel('12500000'), '12.5');
  assert.equal(rentLineText(2039280), 'Includes ~0.002 SOL to create their USDC account');
});

test('send inputs lock while a send is pending or being checked', () => {
  assert.equal(sendInputsLocked('pending'), true);
  assert.equal(sendInputsLocked('checking'), true);
  for (const stage of ['idle', 'done', 'failed'] as const) assert.equal(sendInputsLocked(stage), false);
});

// Issue #1122: the checking state uses Move's wording and the strip line.
test('send slider copy: checking, with the Move wording', () => {
  const base = { ready: true, amount: '12.5', address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' };
  assert.deepEqual(sendSliderCopy({ ...base, stage: 'checking' }), {
    small: 'Step 1 of 1 · checking',
    strong: 'Tap to check again',
  });
  assert.equal(SEND_CHECKING_STRIP, 'Checking your send. It may still arrive.');
  assert.equal(
    sendSliderCopy({ ...base, stage: 'failed' }).small,
    'Send failed · money is safe',
    'a failure before the network accepted the send keeps the money-is-safe line',
  );
});
