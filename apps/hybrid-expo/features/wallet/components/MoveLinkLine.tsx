/**
 * MoveLinkLine — the gold curve that links the picked From row to the picked
 * To row (issue #1063; the mock's `.wire` / `drawWires` drawing in
 * docs/design/wallet.html, group 1 > "Move", group 3 > "Token to app"): one
 * cubic from the From row's right edge to the To row's left edge whose two
 * control points sit at the horizontal midpoint between the columns, one at
 * each end's height, in the theme gold, 1.6 px wide. The Move node takes its
 * place on the line, halfway between the two ends, in the panel itself.
 *
 * The SVG covers the whole rows row, so the two ends arrive in its own
 * coordinates; the caller clamps a scrolled-out end to its list's visible
 * top/bottom edge. The overlay is never a touch target — the rows under it
 * stay live — and it renders only while both sides have a picked row.
 */

import { StyleSheet, View } from 'react-native';
import { Path, Svg } from 'react-native-svg';
import { swapTheme as color } from '@/features/swap/swap.theme';

const styles = StyleSheet.create({
  // Above the two lists; the coordinates are the rows row's own.
  overlay: { ...StyleSheet.absoluteFillObject },
});

export function MoveLinkLine(props: {
  /** The rows row's size, the SVG viewport. */
  width: number;
  height: number;
  /** The line's ends: the picked rows' middle heights at their facing edges. */
  from: { x: number; y: number };
  to: { x: number; y: number };
}) {
  const { width, height, from, to } = props;
  // The mock: `M x1 y1 C (x1+x2)/2 y1, (x1+x2)/2 y2, x2 y2`. At its middle
  // the curve passes exactly through ((x1+x2)/2, (y1+y2)/2) — the node's seat.
  const midX = (from.x + to.x) / 2;
  const path = `M ${from.x} ${from.y} C ${midX} ${from.y}, ${midX} ${to.y}, ${to.x} ${to.y}`;
  return (
    <View pointerEvents="none" style={styles.overlay}>
      <Svg width={width} height={height}>
        <Path d={path} stroke={color.gold} strokeWidth={1.6} fill="none" />
      </Svg>
    </View>
  );
}
