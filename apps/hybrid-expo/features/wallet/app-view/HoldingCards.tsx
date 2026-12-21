import { type ReactNode } from 'react';
import { Modal, Pressable, View, Text, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { swapTheme as c } from '@/features/swap/swap.theme';

export const usd = (n: number | null | undefined) =>
  n != null && Number.isFinite(n) ? n.toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : '—';
export const h = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  card: {
    borderRadius: 13,
    padding: 10,
    gap: 5,
    backgroundColor: c.card,
    borderColor: c.border,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexWrap: 'wrap',
  },
  label: { fontSize: 15, fontWeight: '600', color: c.text, fontVariant: ['tabular-nums'] },
  note: { fontSize: 12, color: c.dim, fontVariant: ['tabular-nums'] },
  link: { fontSize: 14, fontWeight: '600', color: c.gold, paddingVertical: 12 },
  track: { height: 5, borderRadius: 3, backgroundColor: c.border, marginTop: 4 },
  dot: {
    position: 'absolute',
    backgroundColor: c.text,
    width: 7,
    height: 9,
    top: -2,
    marginLeft: -3,
    borderRadius: 4,
  },
});
export function Link({
  children,
  press,
  disabled = false,
}: {
  children: string;
  press: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={press}>
      <Text style={[h.link, disabled && { color: c.dim }]}>{children}</Text>
    </Pressable>
  );
}
export function Tray({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <Modal transparent animationType="none" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#0009' }}>
        <Pressable style={{ flex: 1 }} accessibilityLabel="Dismiss" onPress={close} />
        <View
          style={{
            maxHeight: '82%',
            backgroundColor: c.navy,
            borderTopLeftRadius: 22,
            borderTopRightRadius: 22,
            padding: 18,
            paddingBottom: 38,
          }}
        >
          <View style={h.row}>
            <Text style={[h.label, { flex: 1, fontSize: 18 }]}>{title}</Text>
            <Link press={close}>Done</Link>
          </View>
          <ScrollView contentContainerStyle={{ gap: 12 }}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}
export function Card({ press, children }: { press: () => void; children: ReactNode }) {
  const { width, fontScale } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={press}
      style={[h.card, { width: width / fontScale < 330 ? '100%' : '49%' }]}
    >
      {children}
    </Pressable>
  );
}
