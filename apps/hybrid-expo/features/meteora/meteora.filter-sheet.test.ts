/**
 * The Pools filter sheet is visible (#1108).
 *
 * #1108 bug: tapping the filter button opened a blank dimmed screen — the
 * sheet rendered, but DiscoveryBottomSheet's default backdrop is a flex:1
 * view stacked above the sheet (min-height = window height), so the sheet
 * was pushed below the visible area. The fix is the Polymarket pattern:
 * pass BOTH rootStyle (bottom-anchored root) and backdropStyle (absolutely
 * positioned dim behind the sheet) to DiscoveryBottomSheet.
 *
 * Source check, in the style of
 * features/wallet/components/connect.flow.test.ts: it reads
 * MeteoraFilterSheet.tsx and locks the two props in the shell's opening
 * tag, so a later edit cannot silently drop either and blank the sheet
 * again.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'components', 'MeteoraFilterSheet.tsx'),
  'utf8',
);

describe('the filter sheet passes the visibility styles to the shell (#1108)', () => {
  // The props sit in the <DiscoveryBottomSheet ...> opening tag, before
  // its children; slicing up to that tag's `>` keeps the check on the
  // props, not on anything the sheet body mentions.
  const openingTag = (() => {
    const start = source.indexOf('<DiscoveryBottomSheet');
    assert.ok(start >= 0, 'MeteoraFilterSheet.tsx renders DiscoveryBottomSheet');
    const end = source.indexOf('>', start);
    return source.slice(start, end);
  })();

  it('passes BOTH rootStyle and backdropStyle to DiscoveryBottomSheet', () => {
    assert.match(openingTag, /rootStyle=\{styles\.sheetRoot\}/);
    assert.match(openingTag, /backdropStyle=\{styles\.sheetBackdrop\}/);
  });

  it('keeps the absolute-fill backdrop and bottom-anchored root styles', () => {
    // The backdrop style must be absolutely positioned (not a flex:1 view
    // stacked above the sheet) and must keep the Meteora dim color.
    const backdrop = source.match(/sheetBackdrop: \{[\s\S]*?\},/);
    assert.ok(backdrop, 'styles.sheetBackdrop exists');
    assert.match(backdrop[0], /StyleSheet\.absoluteFillObject/);
    assert.match(backdrop[0], /backgroundColor: METEORA_TINTS\.backdrop/);
    // The root must anchor the sheet to the bottom of the modal.
    const root = source.match(/sheetRoot: \{[\s\S]*?\},/);
    assert.ok(root, 'styles.sheetRoot exists');
    assert.match(root[0], /justifyContent: 'flex-end'/);
  });
});
