import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { semantic, tokens } from '@/theme';

type Slot = { key: string; value: string; digit: boolean };
function slotsFor(value: string): Slot[] {
  const decimal = value.lastIndexOf('.');
  const before = decimal >= 0 ? value.slice(0, decimal) : value;
  const after = decimal >= 0 ? value.slice(decimal + 1) : '';
  let integerDigit = 0;
  let fractionDigit = 0;
  let fractionText = 0;
  const slots: Slot[] = [];
  for (let i = before.length - 1; i >= 0; i -= 1) {
    const char = before[i];
    if (/\d/.test(char)) slots.unshift({ key: `i${integerDigit++}`, value: char, digit: true });
    else slots.unshift({ key: `is${i}`, value: char, digit: false });
  }
  if (decimal >= 0) slots.push({ key: 'decimal', value: '.', digit: false });
  for (const char of after) {
    if (/\d/.test(char)) slots.push({ key: `f${fractionDigit++}`, value: char, digit: true });
    else slots.push({ key: `fs${fractionText++}`, value: char, digit: false });
  }
  return slots;
}

export type RollingNumberProps = {
  /** Already formatted display value. Never converted to a floating point number. */
  value: string;
  /** Immediately replaces all visible digits, including outgoing animated content. */
  masked?: boolean;
  /** A single accessible value; ignored while masked. */
  accessibilityLabel?: string;
  /** Optional caller sizing and typography. */
  /** Keep fixed-height glyphs out of Yoga baseline measurement during animated layout. */
  centerGlyphs?: boolean;
  digitHeight?: number;
  textStyle?: StyleProp<TextStyle>;
};

function RollingDigit({
  place,
  value,
  reducedMotion,
  digitHeight = tokens.fontSize.xl,
  textStyle,
}: {
  digitHeight?:number;
  place: string;
  value: string;
  reducedMotion: boolean;
  textStyle: StyleProp<TextStyle>;
}) {
  const position = useSharedValue(Number(value));
  useEffect(() => {
    const next = Number(value);
    if (!Number.isFinite(next)) return;
    position.value = reducedMotion ? next : withTiming(next, { duration: 180 });
  }, [value, reducedMotion, position]);
  const moving = useAnimatedStyle(() => ({
    transform: [{ translateY: -position.value * digitHeight }],
  }));
  return (
    <View key={place} style={[styles.digitWindow,{height:digitHeight}]}>
      <Animated.View style={[styles.digitStrip, moving]}>
        {Array.from({ length: 10 }, (_, digit) => (
          <Text key={digit} style={[styles.text, styles.stripDigit, textStyle,{height:digitHeight}]}>
            {digit}
          </Text>
        ))}
      </Animated.View>
    </View>
  );
}

export default function RollingNumber({
  value,
  masked = false,
  accessibilityLabel,
  centerGlyphs=false,
  digitHeight = tokens.fontSize.xl,
  textStyle,
}: RollingNumberProps) {
  const reducedMotion = useReducedMotion();
  const slots = useMemo(() => slotsFor(value), [value]);
  const visible = masked ? slots.map((slot) => (slot.digit ? '•' : slot.value)).join('') : value;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={masked ? 'Hidden value' : (accessibilityLabel ?? value)}
      style={centerGlyphs ? styles.centeredRow : styles.row}
    >
      {masked ? (
        <Text style={[styles.text, textStyle]}>{visible}</Text>
      ) : (
        slots.map((slot) =>
          slot.digit ? (
            <RollingDigit
              key={slot.key}
              place={slot.key} digitHeight={digitHeight}
              value={slot.value}
              reducedMotion={reducedMotion}
              textStyle={textStyle}
            />
          ) : (
            <Text key={slot.key} style={[styles.text, textStyle]}>
              {slot.value}
            </Text>
          ),
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  centeredRow: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center' },
  row: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'baseline' },
  digitWindow: { height: tokens.fontSize.xl, overflow: 'hidden' },
  digitStrip: { flexDirection: 'column' },
  stripDigit: { height: tokens.fontSize.xl, lineHeight: tokens.fontSize.xl },
  text: {
    color: semantic.text.primary,
    fontSize: tokens.fontSize.xl,
    lineHeight: tokens.fontSize.xl,
    fontVariant: ['tabular-nums'],
  },
});
