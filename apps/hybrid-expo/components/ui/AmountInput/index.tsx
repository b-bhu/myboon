import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { semantic, tokens } from '@/theme';
import RollingNumber from '../RollingNumber';

export type AmountInputHandle = { focus: () => void; dismiss: () => void };
export type AmountInputProps = {
  value: string;
  onChangeText: (draft: string) => void;
  precision: number;
  localeSeparator?: string;
  unit?: string;
  onToggleUnit?: () => void;
  availableText?: string;
  projectedText?: string;
  showKeypad?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  onFocus?: TextInputProps['onFocus'];
  onBlur?: TextInputProps['onBlur'];
  onDismiss?: () => void;
  accessibilityLabel?: string;
  inputRef?: RefObject<TextInput | null>;
  /** Keeps the native keyboard disabled while focus controls a custom keypad. */
  customKeypad?: boolean;
};
export function normalizeAmountDraft(input: string, precision: number, localeSeparator = ','): string | null {
  if (!Number.isInteger(precision) || precision < 0) return null;
  const canonical = localeSeparator !== '.' ? input.replaceAll(localeSeparator, '.') : input;
  if (!/^(?:\d*(?:\.\d*)?)$/.test(canonical) || (canonical.match(/\./g)?.length ?? 0) > 1) return null;
  const fraction = canonical.split('.')[1];
  if (fraction !== undefined && fraction.length > precision) return null;
  return canonical;
}

export const AmountInput = forwardRef<AmountInputHandle, AmountInputProps>(function AmountInput(
  {
    value,
    onChangeText,
    precision,
    localeSeparator,
    unit,
    onToggleUnit,
    availableText,
    projectedText,
    showKeypad = false,
    disabled = false,
    readOnly = false,
    onFocus,
    onBlur,
    onDismiss,
    accessibilityLabel = 'Amount',
    inputRef,
    customKeypad = false,
  },
  forwardedRef,
) {
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInput>(null);
  useEffect(() => {
    if (!focused || !customKeypad) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      input.current?.blur();
      onDismiss?.();
      return true;
    });
    return () => subscription.remove();
  }, [customKeypad, focused, onDismiss]);
  useImperativeHandle(
    forwardedRef,
    () => ({
      focus: () => input.current?.focus(),
      dismiss: () => {
        input.current?.blur();
        onDismiss?.();
      },
    }),
    [onDismiss],
  );
  const editable = !disabled && !readOnly;
  const commit = (candidate: string) => {
    if (!editable) return;
    const valid = normalizeAmountDraft(candidate, precision, localeSeparator);
    if (valid !== null) onChangeText(valid);
  };
  const pressKey = (key: string) => {
    if (key === 'dismiss') {
      input.current?.blur();
      onDismiss?.();
      return;
    }
    if (key === 'backspace') {
      commit(value.slice(0, -1));
      return;
    }
    if (key === 'decimal') {
      commit(value.includes('.') ? value : `${value || '0'}.`);
      return;
    }
    commit(`${value}${key}`);
  };
  return (
    <View style={styles.root}>
      <View style={styles.entry}>
        <View style={styles.valueSlot}>
          {!focused ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Edit ${accessibilityLabel}`}
              disabled={!editable}
              onPress={() => input.current?.focus()}
            >
              <RollingNumber
                value={value}
                accessibilityLabel={accessibilityLabel}
                textStyle={styles.rolling}
              />
            </Pressable>
          ) : null}
          <TextInput
            ref={(node) => {
              input.current = node;
              if (inputRef) inputRef.current = node;
            }}
            accessibilityElementsHidden={!focused}
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ disabled: !editable }}
            keyboardType="decimal-pad"
            showSoftInputOnFocus={!(customKeypad || showKeypad)}
            value={value}
            editable={editable}
            onChangeText={commit}
            onFocus={(event) => {
              setFocused(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocused(false);
              onBlur?.(event);
            }}
            style={[styles.input, !focused && styles.hiddenInput]}
          />
        </View>
        {unit ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Change unit from ${unit}`}
            disabled={!onToggleUnit || disabled}
            onPress={onToggleUnit}
            style={styles.unit}
          >
            <Text style={styles.unitText}>{unit}</Text>
          </Pressable>
        ) : null}
      </View>
      {availableText ? <Text style={styles.meta}>{availableText}</Text> : null}
      {projectedText ? <Text style={styles.meta}>{projectedText}</Text> : null}
      {showKeypad ? <AmountKeypad disabled={!editable} onKey={pressKey} /> : null}
    </View>
  );
});

export function AmountKeypad({ disabled, onKey }: { disabled: boolean; onKey: (key: string) => void }) {
  const rows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['decimal', '0', 'backspace'],
    ['dismiss'],
  ];
  return (
    <View accessibilityLabel="Amount keypad" style={styles.keypad}>
      {rows.map((row, index) => (
        <View key={index} style={styles.keyRow}>
          {row.map((key) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={
                key === 'decimal'
                  ? 'Decimal point'
                  : key === 'backspace'
                    ? 'Delete previous digit'
                    : key === 'dismiss'
                      ? 'Dismiss keypad'
                      : key
              }
              disabled={disabled}
              onPress={() => onKey(key)}
              style={[styles.key, key === 'dismiss' && styles.dismiss]}
            >
              <Text style={styles.keyText}>
                {key === 'decimal' ? '.' : key === 'backspace' ? '⌫' : key === 'dismiss' ? 'Done' : key}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: tokens.spacing.sm },
  entry: { flexDirection: 'row', alignItems: 'center', gap: tokens.spacing.sm },
  valueSlot: { flex: 1, minWidth: 0, justifyContent: 'center' },
  input: {
    width: '100%',
    minWidth: 0,
    color: semantic.text.primary,
    fontSize: tokens.fontSize.xl,
    paddingVertical: tokens.spacing.sm,
  },
  hiddenInput: { position: 'absolute', opacity: 0, height: '100%' },
  rolling: { fontSize: tokens.fontSize.xl },
  unit: {
    paddingHorizontal: tokens.spacing.md,
    paddingVertical: tokens.spacing.sm,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.background.lift,
  },
  unitText: { color: semantic.text.primary, fontWeight: '700' },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.sm },
  keypad: { gap: tokens.spacing.xs },
  keyRow: { flexDirection: 'row', justifyContent: 'center', gap: tokens.spacing.xs },
  key: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.background.surface,
  },
  dismiss: { flex: 3 },
  keyText: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '600' },
});
