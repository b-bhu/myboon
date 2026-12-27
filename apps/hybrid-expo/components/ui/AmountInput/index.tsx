import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react';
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
  /** Opt in to owning the error UI and cancelling any pending confirmation. */
  onInvalidDraft?: () => void;
  accessibilityLabel?: string;
  inputRef?: RefObject<TextInput | null> | ((node: TextInput | null) => void);
  /** Keeps the native keyboard disabled while focus controls a custom keypad. */
  inlineSize?: number;
  currencyPrefix?: string;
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

// Keep digits anchored by decimal place. Long values stay a single wrapping
// string so no digit is lost to a fixed-size animation window.
export function WalletDigits({
  value,
  label,
  size,
  ink,
}: {
  value: string;
  label: string;
  size: number;
  ink: string;
}) {
  const style = {
    fontSize: size,
    fontWeight: '600' as const,
    color: ink,
    fontVariant: ['tabular-nums' as const],
    includeFontPadding: false,
  };
  const point = value.includes('.') ? value.indexOf('.') : value.length;
  if (value.length > 9)
    return (
      <Text accessibilityLabel={label} style={style}>
        {value}
      </Text>
    );
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', flexWrap: 'wrap', overflow: 'hidden' }}
    >
      {Array.from(value, (digit, i) => (
        <Motion.Text
          key={String(i - point) + ':' + digit}
          entering={FadeInUp.duration(190)
            .withInitialValues({ opacity: 0.35, transform: [{ translateY: size * 1.2 }] })
            .reduceMotion(ReduceMotion.System)}
          style={style}
        >
          {digit}
        </Motion.Text>
      ))}
    </View>
  );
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
    onInvalidDraft,
    accessibilityLabel = 'Amount',
    inputRef,
    customKeypad = false,
    inlineSize,
    currencyPrefix,
  },
  forwardedRef,
) {
  const [invalid, setInvalid] = useState(false);
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInput>(null);
  const editable = !disabled && !readOnly;
  // Android blurs the native field when editable switches off. A temporary
  // read-only state must not dismiss a custom keypad under the user's finger.
  const resumeFocus = useRef(false);
  useEffect(() => {
    if (editable && focused && resumeFocus.current) {
      resumeFocus.current = false;
      input.current?.focus();
    }
  }, [editable, focused]);
  const dismiss = useCallback(() => {
    resumeFocus.current = false;
    setFocused(false);
    input.current?.blur();
    onDismiss?.();
  }, [onDismiss]);
  useEffect(() => {
    if (!focused || !customKeypad) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      dismiss();
      return true;
    });
    return () => subscription.remove();
  }, [customKeypad, focused, dismiss]);
  useImperativeHandle(forwardedRef, () => ({
    pressKey: (key) => pressKey(key),
    focus: () => input.current?.focus(),
    dismiss,
  }));
  const commit = (candidate: string) => {
    if (!editable) return;
    // Wallet accepts grouped English amounts without interpreting a thousands
    // separator as a decimal point. Other editors keep their locale behavior.
    const grouped = inlineSize && /^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(candidate);
    const valid = normalizeAmountDraft(
      grouped ? candidate.replaceAll(',', '') : candidate,
      precision,
      inlineSize ? '.' : localeSeparator,
    );
    if (inlineSize) {
      const rejected = valid === null || (precision === 0 && valid.includes('.'));
      if (onInvalidDraft) {
        if (rejected) onInvalidDraft();
      } else setInvalid(rejected);
    }
    if (valid !== null && !(inlineSize && precision === 0 && valid.includes('.')))
      onChangeText(inlineSize && valid.startsWith('.') ? '0' + valid : valid);
  };
  const pressKey = (key: string) => {
    if (key === 'dismiss') return dismiss();
    if (key === 'backspace') {
      commit(value.slice(0, -1));
      return;
    }
    if (key === 'decimal') {
      if (!value.includes('.') || !inlineSize) commit(value.includes('.') ? value : `${value || '0'}.`);
      else onInvalidDraft?.();
      return;
    }
    commit(`${value}${key}`);
  };
  return (
    <View style={styles.root}>
      {invalid && (
        <Text accessibilityRole="alert" style={{ color: '#EF476F', fontSize: 12 }}>
          Invalid amount
        </Text>
      )}
      <View style={[styles.entry, inlineSize ? { gap: 0 } : null]}>
        {inlineSize && currencyPrefix ? (
          <Text style={{ fontSize: inlineSize, color: semantic.text.primary }}>{currencyPrefix}</Text>
        ) : null}
        <View style={styles.valueSlot}>
          {!focused ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Edit ${accessibilityLabel}`}
              accessibilityState={{ disabled: !editable }}
              disabled={!editable}
              onPress={() => input.current?.focus()}
            >
              {inlineSize ? (
                <WalletDigits
                  label={accessibilityLabel ?? value}
                  value={value || '0.00'}
                  ink={semantic.text.primary}
                  size={inlineSize}
                />
              ) : (
                <RollingNumber
                  value={value}
                  accessibilityLabel={accessibilityLabel}
                  textStyle={styles.rolling}
                />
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
            caretHidden={readOnly}
            contextMenuHidden={readOnly}
            onChangeText={commit}
            onFocus={(event) => {
              setFocused(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              if (customKeypad && focused && readOnly) {
                resumeFocus.current = true;
                return;
              }
              resumeFocus.current = false;
              setFocused(false);
              onBlur?.(event);
            }}
            selectionColor={inlineSize ? '#FFD166' : undefined}
            cursorColor={inlineSize ? '#FFD166' : undefined}
            placeholder={inlineSize ? '0.00' : undefined}
            placeholderTextColor={inlineSize ? '#9CB8C2' : undefined}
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
  const erased = useRef(false);
  function erase() {
    erased.current = true;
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
              onTouchCancel={() => {
                stop();
                erased.current = false;
              }}
              onPress={() => {
                if (walletHeight && key === 'backspace' && erased.current) {
                  erased.current = false;
                  return;
                }
                onKey(key);
              }}
              style={({ pressed }) => [
                styles.key,
                key === 'dismiss' && styles.dismiss,
                walletHeight
                  ? {
                      minHeight: Math.max(33, Math.min(46.5, walletHeight * 0.0495)),
                      borderRadius: 13,
                      borderWidth: 1,
                      borderColor: pressed ? '#FFD166' : 'transparent',
                      backgroundColor: pressed ? '#185A70' : '#083D50',
                      transform: [{ scale: pressed && !reduced ? 0.94 : 1 }],
                      transitionDuration: reduced ? '0ms' : '140ms',
                    }
                  : null,
              ]}
            >
              <Text
                style={[
                  styles.keyText,
                  walletHeight
                    ? {
                        fontWeight: '500',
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
