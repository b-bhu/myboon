/**
 * Snapshot tests for Meteora's colour token block.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * React-free, react-native-free — imports only meteora.theme.ts, which
 * pulls in the shared pure theme modules (no React surface).
 *
 * The literal maps below are METEORA_COLORS and METEORA_TINTS as they
 * stood when the `hint` token was added (#1088): any edit to an existing
 * key or value fails here. The hint token itself is asserted to exist
 * as a 6-digit hex so later screen issues can rely on it.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { METEORA_COLORS, METEORA_TINTS } from './meteora.theme';

const EXPECTED_COLORS = {
  screen: '#073B4C',
  surface: '#063343',
  surfaceRaised: '#083D50',
  surfaceLift: '#0A4A60',
  surfaceQuiet: '#031F2C',
  border: '#185A70',
  text: '#F5FAFC',
  textDim: '#9CB8C2',
  textFaint: '#6B95A1',
  primary: '#118AB2',
  accent: '#FFD166',
  onAccent: '#031F2C',
  positive: '#06D6A0',
  negative: '#EF476F',
  warning: '#FFD166',
  tokenX: '#9CB8C2',
  tokenY: '#FFD166',
  hint: '#F54B00',
} as const;

const EXPECTED_TINTS = {
  backdrop: 'rgba(3, 31, 44, 0.78)',
  selected: 'rgba(17, 138, 178, 0.18)',
  selectedBorder: 'rgba(17, 138, 178, 0.55)',
  pressed: 'rgba(17, 138, 178, 0.08)',
  positive: 'rgba(6, 214, 160, 0.1)',
  positiveBorder: 'rgba(6, 214, 160, 0.34)',
  negative: 'rgba(239, 71, 111, 0.08)',
  negativeBorder: 'rgba(239, 71, 111, 0.34)',
  warning: 'rgba(255, 209, 102, 0.1)',
  warningBorder: 'rgba(255, 209, 102, 0.34)',
  info: 'rgba(17, 138, 178, 0.08)',
  infoBorder: 'rgba(17, 138, 178, 0.34)',
} as const;

describe('meteora theme hint token', () => {
  it('defines hint as Meteora orange, a 6-digit hex', () => {
    assert.equal(METEORA_COLORS.hint, '#F54B00');
    assert.match(METEORA_COLORS.hint, /^#[0-9a-fA-F]{6}$/);
  });

  it('keeps every METEORA_COLORS key and value unchanged with only hint added', () => {
    assert.deepEqual(METEORA_COLORS, EXPECTED_COLORS);
  });

  it('keeps every METEORA_TINTS key and value unchanged', () => {
    assert.deepEqual(METEORA_TINTS, EXPECTED_TINTS);
  });
});
