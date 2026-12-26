/**
 * #1125 source check: the Meteora pool detail bar is the gold-outline button.
 *
 * The 'outline' variant is additive over the shared pair — this pins the
 * view-model union, PinnedActionBarSection's outline branch, the untouched
 * 'primary'/'secondary' skins, and which venues pass which variant. Source
 * checks like connect.flow.test.ts: these are presentational styles, so the
 * files' text is the contract.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));

function source(relPath: string): string {
  return readFileSync(join(dir, relPath), 'utf8');
}

const vm = source('detail-view-model.ts');
const sections = source('detail-sections.tsx');

/** One `key: { … },` block of a StyleSheet.create literal, comments stripped. */
function styleBlock(text: string, name: string): string {
  const start = text.indexOf(`  ${name}: {`);
  assert.ok(start >= 0, `${name} style block is missing`);
  const end = text.indexOf('\n  },', start);
  assert.ok(end > start, `${name} style block has no end`);
  // The terminator cuts the closing brace, so re-attach it and drop the
  // dangling comma it leaves behind.
  return (text.slice(start, end) + ' }')
    .replace(/\/\/.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/, }$/, ' }');
}

/** True when the named picker function branches on 'outline'. */
function hasOutlineBranch(functionName: string): boolean {
  const start = sections.indexOf(`function ${functionName}`);
  assert.ok(start >= 0, `${functionName} is missing`);
  const end = sections.indexOf('\n}', start);
  const body = sections.slice(start, end > start ? end : sections.length);
  return body.includes("variant === 'outline'");
}

describe('#1125 the outline variant is additive over the shared pair', () => {
  it("the view-model variant union is 'primary' | 'secondary' | 'outline'", () => {
    assert.match(vm, /variant: 'primary' \| 'secondary' \| 'outline';/);
    // The old union must not survive anywhere else in the contract file.
    assert.equal(/variant: 'primary' \| 'secondary';/.test(vm), false);
  });

  it('PinnedActionBarSection draws the outline variant through its own branch', () => {
    // The three variant pickers each branch on 'outline'.
    assert.ok(hasOutlineBranch('actionButtonSkin'), 'actionButtonSkin lacks an outline branch');
    assert.ok(hasOutlineBranch('actionButtonText'), 'actionButtonText lacks an outline branch');
    assert.ok(hasOutlineBranch('actionButtonSpinnerColor'), 'actionButtonSpinnerColor lacks an outline branch');
    for (const call of [
      'actionButtonSkin(button.variant)',
      'actionButtonText(button.variant)',
      'actionButtonSpinnerColor(button.variant)',
    ]) {
      assert.ok(sections.includes(call), `PinnedActionBarSection does not route through ${call}`);
    }
    // The busy spinner uses the gold text colour.
    assert.match(sections, /variant === 'outline'\) return styles\.actionBarOutlineText\.color;/);
  });

  it('the outline skin is the mock bar: 1px gold, gold text, transparent, 48px', () => {
    assert.equal(
      styleBlock(sections, 'actionBarOutline'),
      "actionBarOutline: { minHeight: 48, backgroundColor: 'transparent', borderWidth: 1, borderColor: semantic.text.accentDim }",
    );
    assert.equal(
      styleBlock(sections, 'actionBarOutlineText'),
      "actionBarOutlineText: { color: semantic.text.accentDim, fontSize: 15, fontWeight: '600' }",
    );
  });

  it("'primary' and 'secondary' skins are unchanged", () => {
    assert.equal(styleBlock(sections, 'actionBarPrimary'), 'actionBarPrimary: { backgroundColor: semantic.text.accent }');
    assert.equal(
      styleBlock(sections, 'actionBarSecondary'),
      'actionBarSecondary: { backgroundColor: semantic.background.lift, borderWidth: 1, borderColor: semantic.border.muted }',
    );
    assert.equal(
      styleBlock(sections, 'actionBarPrimaryText'),
      "actionBarPrimaryText: { color: semantic.background.screen, fontSize: tokens.fontSize.md, fontWeight: '800' }",
    );
    assert.equal(
      styleBlock(sections, 'actionBarSecondaryText'),
      "actionBarSecondaryText: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '800' }",
    );
  });
});

describe('#1125 only Meteora pool detail passes the outline variant', () => {
  it('MeteoraPoolPhaseTwoScreen uses outline for the Create position bar', () => {
    const meteora = source('../meteora/MeteoraPoolPhaseTwoScreen.tsx');
    assert.ok(meteora.includes("variant: 'outline' as const"), 'Meteora bar is not the outline variant');
    assert.equal(meteora.includes("variant: 'primary'"), false, 'Meteora still passes a primary bar button');
    // The gold token, not a new hex.
    assert.ok(sections.includes('borderColor: semantic.text.accentDim'), 'outline skin does not use the gold token');
  });

  it('Polymarket and Pacifica keep their primary/secondary bars', () => {
    for (const relPath of [
      '../polymarket/PolymarketMarketDetailScreen.tsx',
      '../perps/PacificaMarketDetailScreen.tsx',
    ]) {
      const text = source(relPath);
      assert.equal(text.includes("variant: 'outline'"), false, `${relPath}: passes the outline variant`);
      assert.ok(text.includes("variant: 'primary' as const"), `${relPath}: lost its primary bar button`);
    }
  });
});

it('Phoenix uses the connected Solana signer and opens the ticket only for a trading account', () => {
  const screen = source('../perps/PhoenixTrade.tsx');
  assert.match(screen, /wallet\.connected &&/);
  assert.match(screen, /typeof wallet\.signTransaction === 'function'/);
  assert.match(screen, /if \(action === 'Trade'\) setOwner\(session\)/);
  assert.match(screen, /canTrade && owner === session && market.tradeable/);
  assert.match(screen, /tradeConnection\(wallet\.connection\)/);
  assert.doesNotMatch(screen, /externalOnly/);
});
