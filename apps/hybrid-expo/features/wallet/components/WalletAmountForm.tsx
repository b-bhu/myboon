import type { ReactNode, RefObject } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { AmountKeypad, type AmountInputHandle } from '@/components/ui/AmountInput';

// The pair, shortcuts, disclosure, keypad and primary target are siblings. Keep
// the keypad out of the amount column even when the secondary field is focused.
export function WalletAmountForm({
  first,
  second,
  sizing,
  facts,
  editor,
  editing,
  primary,
}: {
  first: ReactNode;
  second: ReactNode;
  sizing: ReactNode;
  facts: ReactNode;
  editor: RefObject<AmountInputHandle | null>;
  editing: boolean;
  primary: (minHeight: number) => ReactNode;
}) {
  const { height } = useWindowDimensions();
  const short = height <= 760;
  const row = {
    minHeight: short ? 80 : 93,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: short ? 12 : 15,
    paddingVertical: short ? 5 : 8,
  };
  return (
    <View>
      <View style={{ borderRadius: 18, backgroundColor: '#031F2C' }}>
        <View style={row}>{first}</View>
        <View style={[row, { borderTopWidth: 1, borderTopColor: '#185A70' }]}>{second}</View>
      </View>
      <View style={{ marginTop: short ? 3 : 5 }}>{sizing}</View>
      {facts}
      {editing && (
        <AmountKeypad walletHeight={height} disabled={false} onKey={(key) => editor.current?.pressKey(key)} />
      )}
      {primary(height <= 720 ? 54 : 58)}
    </View>
  );
}
