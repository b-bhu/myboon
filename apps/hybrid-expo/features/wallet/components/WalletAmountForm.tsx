import { useLayoutEffect, type ReactNode } from 'react';
import { KeyboardController, useKeyboardState } from 'react-native-keyboard-controller';
import { View, useWindowDimensions, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { AmountKeypad } from '@/components/ui/AmountInput';

export function walletPrimaryHeight(height: number) {
  return height <= 720 ? 54 : 58;
}

export function walletRowHeight(height: number, compact = false) {
  return compact && height <= 610 ? 74 : height <= 760 ? 80 : 93;
}

// The pair, shortcuts, disclosure, keypad and primary target are siblings. Keep
// the keypad out of the amount column even when the secondary field is focused.
export function WalletAmountForm({
  divider,
  picker,
  first,
  second,
  sizing,
  facts,
  onPairLayout,
  rowStyle,
  onKey,
  disabled = false,
  editing,
  primary,
}: {
  divider?: ReactNode;
  picker?: ReactNode;
  first: ReactNode;
  second: ReactNode;
  sizing: ReactNode;
  facts: ReactNode;
  onPairLayout?: (event: LayoutChangeEvent) => void;
  rowStyle?: ViewStyle;
  onKey: (key: string) => void;
  disabled?: boolean;
  editing: boolean;
  // Swap keeps the measured primary outside its scrolling content.
  primary?: (minHeight: number) => ReactNode;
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
    minHeight: walletRowHeight(height),
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: short ? 12 : 15,
    paddingVertical: short ? 5 : 8,
    ...rowStyle,
  };
  return (
    <View>
      {picker ?? (
        <>
          <View onLayout={onPairLayout} style={{ borderRadius: 18, backgroundColor: '#031F2C' }}>
            <View style={row}>{first}</View>
            <View style={{ ...row, borderTopWidth: 1, borderTopColor: '#185A70' }}>{second}</View>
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
            disabled={disabled || !!picker}
            onKey={onKey}
          />
        )}
        {primary?.(walletPrimaryHeight(height))}
      </View>
    </View>
  );
}
