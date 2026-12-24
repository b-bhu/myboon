import { createContext, useContext } from 'react';
import { Pressable, Text, View, useColorScheme, useWindowDimensions, StyleSheet } from 'react-native';
import { tokens } from '@/theme';
const c = tokens.colors;
const dark = {
  bg: c.walletCore,
  card: c.backgroundDark,
  inset: c.ground,
  border: c.borderMuted,
  text: c.bone,
  muted: c.textDim,
  accent: c.accent,
  gain: c.viridian,
  loss: '#FF6988',
  gold: c.accent,
};
const light = {
  bg: '#F3F9FB',
  card: '#FFFFFF',
  inset: '#E6F1F5',
  border: '#B8D1DC',
  text: c.walletCore,
  muted: '#476571',
  accent: '#805300',
  gain: '#007357',
  loss: '#B32246',
  gold: c.accent,
};
export const Palette = createContext<typeof dark | typeof light>(dark);
export function usePalette() {
  return useContext(Palette);
}
export function useSystemPalette() {
  return useColorScheme() === 'light' ? light : dark;
}
export const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexWrap: 'wrap',
  },
  label: { fontSize: 12, flexShrink: 1, fontVariant: ['tabular-nums'] },
  bold: { fontSize: 15, fontWeight: '700', flexShrink: 1, fontVariant: ['tabular-nums'] },
  item: { paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, gap: 10 },
  button: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  track: { height: 5, borderRadius: 4, flexDirection: 'row', alignItems: 'center' },
});
// Give narrow text engines legal break points in long alphanumeric tickers.
export const wrapSymbol = (value: string) =>
  value.length > 10 ? value.replace(/(.{5})(?=.)/g, '$1\u200b') : value;
export const mask = '••••';
export const usd = (v: number | string | null, signed = false, price = false) => {
  if (v === null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return (
    (n < 0 ? '−' : signed && n > 0 ? '+' : '') +
    '$' +
    Math.abs(n).toLocaleString('en-US', {
      minimumFractionDigits: price ? 0 : 2,
      maximumFractionDigits: price ? 18 : 6,
    })
  );
};
export const utc = (n: number | null) =>
  n == null ? '—' : new Date(n).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
export const tone = (c: ReturnType<typeof usePalette>, n: number | string | null) =>
  Number(n) > 0 ? c.gain : Number(n) < 0 ? c.loss : c.text;
export function Note({ children }: { children: React.ReactNode }) {
  const c = usePalette();
  return <Text style={[s.label, { color: c.muted }]}>{children}</Text>;
}
export function Action({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={[s.button, { maxWidth: '100%' }]}
      onPress={onPress}
    >
      <Text style={{ color: disabled ? c.muted : c.accent, fontWeight: '700', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}
export function Stats({ items }: { items: string[][] }) {
  const c = usePalette(),
    { width, fontScale } = useWindowDimensions();
  const stack = fontScale > 1.35 || items.some(([, v]) => v.length * fontScale > width / 30);
  return (
    <View style={{ flexDirection: stack ? 'column' : 'row', gap: 10 }}>
      {items.map(([label, value], i) => (
        <View
          key={label}
          style={
            stack ? s.line : { flex: i ? 1 : 1.15, gap: 4, alignItems: i === 2 ? 'flex-end' : 'flex-start' }
          }
        >
          <Note>{label}</Note>
          <Text style={[s.bold, { fontSize: width < 360 ? 13 : 15, color: c.text }]}>{value}</Text>
        </View>
      ))}
    </View>
  );
}
