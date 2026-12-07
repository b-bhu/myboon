/**
 * The withdrawal swap-impact rule: the 10bp limit still holds, but a small
 * amount that costs only cents is no longer refused.
 *
 * Quotes below are the live ones asked of the bridge on 2026-12-07
 * (Polygon pUSD -> Solana USDC).
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test features/polymarket/withdraw-impact.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withdrawalImpactError } from './withdraw-impact';

describe('withdrawalImpactError', () => {
  it('lets small amounts through even when the percent looks high', () => {
    assert.equal(withdrawalImpactError(0.5133602664522948, 3), null); // about 1.5 cents
    assert.equal(withdrawalImpactError(0.4119927633898127, 5), null);
    assert.equal(withdrawalImpactError(0.1376307481422647, 10), null);
    assert.equal(withdrawalImpactError(0.10897812255887945, 100), null); // about 11 cents
  });

  it('lets under-limit impacts through at any size', () => {
    assert.equal(withdrawalImpactError(0.05879213533717272, 250), null);
    assert.equal(withdrawalImpactError(0.023936792243357267, 5000), null);
    assert.equal(withdrawalImpactError(0.0999, 100000), null);
  });

  it('refuses an over-limit impact that also costs real money', () => {
    const text = withdrawalImpactError(0.15, 500); // 75 cents
    assert.ok(text);
    assert.match(text, /^Bridge swap impact is 0\.150% \(about \$0\.75\)/);
    assert.match(text, /Try a smaller amount/);
  });

  it('the dollar floor is exact: just under passes, at it refuses', () => {
    assert.equal(withdrawalImpactError(0.1, 249), null); // $0.249
    assert.ok(withdrawalImpactError(0.1, 250)); // $0.25
  });

  it('always refuses a thin-pool impact, however small the amount', () => {
    const text = withdrawalImpactError(1.2, 5); // 6 cents, but 1.2%
    assert.ok(text);
    assert.match(text, /^Bridge swap impact is 1\.200%/);
    assert.match(text, /Try again later/);
  });

  it('refuses an unknown impact or amount', () => {
    assert.match(withdrawalImpactError(Number.NaN, 10) ?? '', /^Bridge swap impact is unknown/);
    assert.match(withdrawalImpactError(0.05, Number.NaN) ?? '', /^Bridge swap impact is unknown/);
  });

  it('every refusal starts the way the Move leg passes through', () => {
    for (const text of [withdrawalImpactError(0.15, 500), withdrawalImpactError(2, 10), withdrawalImpactError(Number.NaN, 1)]) {
      assert.ok(text?.startsWith('Bridge swap impact is '));
    }
  });
});
