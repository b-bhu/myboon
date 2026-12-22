import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { semantic, tokens } from '@/theme';
import Motion, { FadeInUp, Easing, ReduceMotion, useReducedMotion } from 'react-native-reanimated';
import RollingNumber from '../RollingNumber';

export type AmountInputHandle = { focus: () => void; dismiss: () => void; pressKey: (key: string) => void };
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
  inputRef?: RefObject<TextInput | null> | ((node: TextInput | null) => void);
  /** Keeps the native keyboard disabled while focus controls a custom keypad. */
  inlineSize?: number;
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
    inlineSize,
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
  useImperativeHandle(forwardedRef, () => ({
    pressKey: (key) => pressKey(key),
    focus: () => input.current?.focus(),
    dismiss: () => {
      input.current?.blur();
      onDismiss?.();
    },
  }));
  const editable = !disabled && !readOnly;
  const commit = (candidate: string) => {
    if (!editable) return;
    const valid = normalizeAmountDraft(candidate, precision, localeSeparator);
    if (valid !== null && !(inlineSize && precision === 0 && valid.includes('.')))
      onChangeText(inlineSize && valid.startsWith('.') ? '0' + valid : valid);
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
      if (!value.includes('.') || !inlineSize) commit(value.includes('.') ? value : `${value || '0'}.`);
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
              {inlineSize ? (
                <Text
                  accessibilityLabel={accessibilityLabel}
                  style={{
                    fontSize: inlineSize,
                    fontWeight: '600',
                    color: semantic.text.primary,
                    fontVariant: ['tabular-nums'],
                    includeFontPadding: false,
                  }}
                >
                  {value || '0.00'}
                </Text>
              ) : (
                <RollingNumber value={value} accessibilityLabel={accessibilityLabel} textStyle={styles.rolling} />
              )}
            </Pressable>
          ) : null}
          <TextInput
            ref={(node) => {
              input.current = node;
              if (typeof inputRef === 'function') inputRef(node);
              else if (inputRef) inputRef.current = node;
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
            selectionColor={inlineSize ? '#FFD166' : undefined}
            cursorColor={inlineSize ? '#FFD166' : undefined}
            placeholder={inlineSize ? '0.00' : undefined}
            style={[
              styles.input,
              inlineSize
                ? { fontSize: inlineSize, fontWeight: '600', paddingVertical: 0, fontVariant: ['tabular-nums'] }
                : null,
              !focused && styles.hiddenInput,
            ]}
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

export function AmountKeypad({
  disabled,
  onKey,
  walletHeight,
}: {
  walletHeight?: number;
  disabled: boolean;
  onKey: (key: string) => void;
}) {
  const reduced = useReducedMotion();
  const latest = useRef(onKey);
  latest.current = onKey;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function stop() {
    clearTimeout(timer.current);
  }
  function erase() {
    stop();
    latest.current('backspace');
    timer.current = setTimeout(function repeat() {
      latest.current('backspace');
      timer.current = setTimeout(repeat, 85);
    }, 400);
  }
  useEffect(() => stop, [disabled]);
  const short = !!walletHeight && walletHeight <= 760;
  const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['decimal', '0', 'backspace'], ['dismiss']];
  const content = (
    <View
      accessibilityLabel="Amount keypad"
      style={walletHeight ? { gap: short ? 2.25 : 3, paddingBottom: short ? 6 : 9 } : styles.keypad}
    >
      {rows.slice(0, walletHeight ? 4 : 5).map((row, index) => (
        <View key={index} style={[styles.keyRow, walletHeight ? { gap: short ? 6 : 7 } : null]}>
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
              onPressIn={walletHeight && key === 'backspace' ? erase : undefined}
              onPressOut={stop}
              onTouchEnd={stop}
              onTouchCancel={stop}
              onPress={walletHeight && key === 'backspace' ? undefined : () => onKey(key)}
              style={({ pressed }) => [
                styles.key,
                key === 'dismiss' && styles.dismiss,
                walletHeight
                  ? {
                      minHeight: Math.max(33, Math.min(46.5, walletHeight * 0.0495)),
                      borderRadius: 13,
                      borderWidth: 1,
                      borderColor: pressed ? '#FFD166' : 'transparent',
                      backgroundColor: pressed ? '#665735' : '#083D50',
                      transform: [{ scale: pressed && !reduced ? 0.94 : 1 }],
                      transitionDuration: reduced ? 0 : 140,
                    }
                  : null,
              ]}
            >
              <Text
                style={[
                  styles.keyText,
                  walletHeight
                    ? {
                        fontSize: key === 'backspace' ? 21 : 25,
                        color: key === 'backspace' ? '#FFD166' : '#F5FAFC',
                        includeFontPadding: false,
                      }
                    : null,
                ]}
              >
                {key === 'decimal' ? '.' : key === 'backspace' ? '⌫' : key === 'dismiss' ? 'Done' : key}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
  return walletHeight ? (
    <Motion.View
      entering={FadeInUp.duration(220)
        .easing(Easing.out(Easing.ease))
        .withInitialValues({ opacity: 0.3, transform: [{ translateY: 12 }] })
        .reduceMotion(ReduceMotion.System)}
    >
      {content}
    </Motion.View>
  ) : (
    content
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
