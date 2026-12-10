/**
 * Wallet app view — the Meteora mark (issue #1155, design meteora.mock.html
 * at 6f2fb95c, `MK` + `.mk16`): a short diagonal stroke ending in a filled
 * circle, in the Meteora hint colour (`METEORA_COLORS.hint`, #1088).
 *
 * Drawn at 16px in the app view's header title, beside the "Meteora" text,
 * per the mock's `.hdr h1` (title row, 8px gap). Decorative: the title Text
 * carries the header role, so the mark is hidden from accessibility.
 */

import Svg, { Circle, Path } from 'react-native-svg';

import { METEORA_COLORS } from '@/features/meteora/meteora.theme';

/** The mock's `MK` glyph: viewBox 0 0 24 24, diagonal stroke + filled circle. */
export function MeteoraMark() {
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24" accessible={false}>
      <Path
        d="M3 21L14 10"
        stroke={METEORA_COLORS.hint}
        strokeWidth={2.4}
        strokeLinecap="round"
      />
      <Circle cx={16.5} cy={7.5} r={4.5} fill={METEORA_COLORS.hint} />
    </Svg>
  );
}
