import { useLayoutEffect, type ReactNode, type RefObject } from 'react';
import { KeyboardController, useKeyboardState } from 'react-native-keyboard-controller';
import { View, useWindowDimensions } from 'react-native';
import { AmountKeypad, type AmountInputHandle } from '@/components/ui/AmountInput';

// The pair, shortcuts, disclosure, keypad and primary target are siblings. Keep
// the keypad out of the amount column even when the secondary field is focused.
export function WalletAmountForm({
  divider,
  picker,
  first,
  second,
  sizing,
  facts,
  editor,
  editing,
  primary,
}: {
  divider?: ReactNode;
  picker?: ReactNode;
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
  const nativeVisible = useKeyboardState((state) => state.isVisible);
  // Android can transfer an existing IME to the custom editor even with
  // showSoftInputOnFocus off. Hide it without blurring the amount field.
  useLayoutEffect(() => {
    if (editing && !picker && nativeVisible) void KeyboardController.dismiss({ keepFocus: true });
  }, [editing, picker, nativeVisible]);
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
      {picker ?? (
        <>
          <View style={{ borderRadius: 18, backgroundColor: '#031F2C' }}>
            <View style={row}>{first}</View>
            <View style={[row, { borderTopWidth: 1, borderTopColor: '#185A70' }]}>{second}</View>
            {divider && (
              <View
                pointerEvents="box-none"
                style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}
              >
                {divider}
              </View>
            )}
          </View>
          <View style={{ marginTop: short ? 3 : 5 }}>{sizing}</View>
        </>
      )}
      <View
        pointerEvents={picker ? 'none' : 'auto'}
        aria-hidden={!!picker}
        importantForAccessibility={picker ? 'no-hide-descendants' : 'auto'}
        style={{ opacity: picker ? 0.3 : 1 }}
      >
        {facts}
        {editing && !nativeVisible && (
          <AmountKeypad
            walletHeight={height}
            disabled={!!picker}
            onKey={(key) => editor.current?.pressKey(key)}
          />
        )}
        {primary(height <= 720 ? 54 : 58)}
      </View>
    </View>
  );
}
