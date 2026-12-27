import { View, Text, StyleSheet } from 'react-native';
import { semantic, tokens } from '@/theme';

export function rangePosition(
  value: number | null | undefined,
  min: number | null | undefined,
  max: number | null | undefined,
): number | null {
  if (
    value == null ||
    min == null ||
    max == null ||
    !Number.isFinite(value) ||
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min === max
  )
    return null;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}
export type RangeIndicatorProps = {
  min: number | null;
  max: number | null;
  mark: number | null;
  entryMark?: number | null;
  fill?: { from: number; to: number; color?: string };
  startLabel: string;
  endLabel: string;
  description: string;
  startColor?: string;
  endColor?: string;
  markLabel?: string;
  /** A parent button speaks the labels. Color the two sides below the labels. */
  splitEdge?: boolean;
};
export default function RangeIndicator({
  min,
  max,
  mark,
  entryMark,
  fill,
  startLabel,
  endLabel,
  description,
  startColor = semantic.text.dim,
  endColor = semantic.text.dim,
  markLabel,
  splitEdge = false,
}: RangeIndicatorProps) {
  const markPosition = rangePosition(mark, min, max);
  const entryPosition = rangePosition(entryMark, min, max);
  const fillStart = fill ? rangePosition(fill.from, min, max) : null;
  const fillEnd = fill ? rangePosition(fill.to, min, max) : null;
  const visibleFill = fillStart !== null && fillEnd !== null;
  const left = visibleFill ? Math.min(fillStart, fillEnd) : 0;
  const width = visibleFill ? Math.abs(fillEnd! - fillStart!) : 0;
  return (
    <View
      accessible={!splitEdge}
      accessibilityElementsHidden={splitEdge}
      importantForAccessibility={splitEdge ? 'no-hide-descendants' : 'auto'}
      style={splitEdge && { flexDirection: 'column-reverse', gap: 6 }}
      accessibilityRole="summary"
      accessibilityLabel={[description, markLabel].filter(Boolean).join('. ')}
    >
      <View style={splitEdge ? [styles.track, { height: 3 }] : styles.track}>
        {splitEdge && markPosition !== null ? (
          <View style={{ flexDirection: 'row', flex: 1 }}>
            <View style={{ width: `${markPosition * 100}%`, backgroundColor: startColor }} />
            <View style={{ flex: 1, backgroundColor: endColor }} />
          </View>
        ) : visibleFill ? (
          <View
            pointerEvents="none"
            style={[
              styles.fill,
              {
                left: `${left * 100}%`,
                width: `${width * 100}%`,
                backgroundColor: fill?.color ?? semantic.text.accent,
              },
            ]}
          />
        ) : null}
        {entryPosition !== null ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            style={[styles.entry, { left: `${entryPosition * 100}%` }]}
          />
        ) : null}
        {markPosition !== null ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            style={[
              styles.mark,
              { left: `${markPosition * 100}%` },
              splitEdge && {
                top: -2,
                width: 7,
                height: 7,
                backgroundColor: semantic.text.primary,
                marginLeft: -3.5 + (0.5 - markPosition) * 7,
              },
            ]}
          />
        ) : null}
      </View>
      <View style={styles.labels}>
        <Text style={[styles.label, { color: startColor }]}>{startLabel}</Text>
        <Text style={[styles.label, { color: endColor, textAlign: 'right' }]}>{endLabel}</Text>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  track: {
    height: 5,
    position: 'relative',
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.background.lift,
    overflow: 'visible',
  },
  fill: { position: 'absolute', top: 0, bottom: 0, borderRadius: tokens.radius.full },
  entry: {
    position: 'absolute',
    top: -3,
    width: 2,
    height: 11,
    marginLeft: -1,
    backgroundColor: semantic.text.primary,
  },
  mark: {
    position: 'absolute',
    top: -4,
    width: 3,
    height: 13,
    marginLeft: -1.5,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.text.accent,
  },
  labels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: tokens.spacing.xs },
  label: { flex: 1, color: semantic.text.dim, fontSize: tokens.fontSize.xs },
});
