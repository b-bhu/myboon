import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { semantic, tokens } from '@/theme';
import { isPolymarketPreviewEnabled } from './navigationSession';
import {
  createOperationGuard, latestAttempt, operationKey,
  type OperationAttempt, type OperationIntent, type OperationOwner,
} from './operationGuard';

export function operationsEnabled() {
  return isPolymarketPreviewEnabled() && process.env.EXPO_PUBLIC_POLYMARKET_OPERATIONS === '1' &&
    process.env.EXPO_PUBLIC_PREDICT_E2E !== '1';
}

export const operations = createOperationGuard(AsyncStorage, operationsEnabled);
export function useOperations(owner: OperationOwner) {
  const key = operationKey(owner);
  const { signer, wallet } = owner;
  const [data, set] = useState<{ key: string; rows?: OperationAttempt[]; error?: boolean }>();
  const [reload, refresh] = useState(0);
  useFocusEffect(useCallback(() => {
    void reload;
    let version = 0;
    const read = () => {
      const generation = ++version;
      void operations.list({ signer, wallet }).then(rows => {
        if (generation === version) set({ key, rows });
      }).catch(() => {
        if (generation === version) set(before => ({ key, rows: before?.key === key ? before.rows : undefined, error: true }));
      });
    };
    const stop = operations.subscribe({ signer, wallet }, read);
    const app = AppState.addEventListener('change', state => { if (state === 'active') read(); });
    read();
    return () => { version++; stop(); app.remove(); };
  }, [key, signer, wallet, reload]));
  return { ...(data?.key === key ? data : {}), retry: () => refresh(n => n + 1) };
}

export function CheckAction({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} style={styles.action} onPress={onPress}>
    <Text style={styles.link}>{label}</Text>
  </Pressable>;
}

type Props = {
  intent: OperationIntent;
  /** Includes the full reviewed terms and expiry. Never written to storage. */
  reviewKey: string;
  eligible: boolean;
  label: string;
  secondaryText: string;
  dispatch?: Parameters<typeof operations.start>[3];
  verify: Parameters<typeof operations.check>[3];
  onResolved?: (row: OperationAttempt) => void;
  onRefused?: (row: OperationAttempt) => void;
  /** The enclosing draft can outlive this exact quote. Never an authorization callback. */
  onDetachedReceipt?: (row: OperationAttempt) => void;
};

export function OperationConfirm(props: Props) {
  const key = JSON.stringify([operationKey(props.intent.owner), props.intent.kind, props.intent.subject]);
  return <Control {...props} key={key} />;
}

function Control({ intent, reviewKey, eligible, label, secondaryText, dispatch, verify, onResolved, onRefused,
  onDetachedReceipt }: Props) {
  const { rows, error, retry } = useOperations(intent.owner);
  const row = rows && latestAttempt(rows, intent);
  const pending = row?.state === 'pending' || row?.state === 'prepared';
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState(false);
  const [focused, setFocused] = useState(false);
  const [revision, reset] = useState(0);
  const lock = useRef(false);
  const live = useRef(false);
  const epoch = useRef(0);
  const valid = eligible && operationsEnabled();
  const invalidate = useCallback(() => { epoch.current++; }, []);
  useLayoutEffect(() => {
    invalidate();
    return invalidate;
  }, [reviewKey, valid, invalidate]);
  useFocusEffect(useCallback(() => {
    const focus = (state: string) => {
      live.current = state === 'active';
      setFocused(live.current);
      if (live.current) setBusy(lock.current);
      else {
        epoch.current++;
        reset(n => n + 1);
      }
    };
    focus(AppState.currentState);
    const sub = AppState.addEventListener('change', focus);
    return () => {
      sub.remove();
      live.current = false;
      epoch.current++;
      setFocused(false);
      reset(n => n + 1);
    };
  }, []));
  const run = useCallback(async (check: boolean) => {
    if (!live.current || lock.current || !rows || error) return;
    if (check ? !pending : pending || !valid || !dispatch || done) return;
    const generation = epoch.current;
    const current = () => live.current && generation === epoch.current && AppState.currentState === 'active';
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      const result = check ? await operations.check(intent, row!.id, current, verify)
        : await operations.start(intent, row?.id ?? null, current, dispatch!);
      if (!current()) {
        // A stream invalidation can replace the control after dispatch but
        // before the ACK. Hand off only this submit's own durable receipt.
        if (!check && AppState.currentState === 'active' && operationsEnabled() &&
            ((result?.state === 'accepted' && result.orderId) || (result?.state === 'failed' && result.refusal))) {
          onDetachedReceipt?.(result);
        }
        return;
      }
      if (!result) setNotice('Another check is in progress.');
      else if (result.state === 'accepted' || result.state === 'completed') {
        setDone(true);
        setNotice(result.state === 'accepted' ? 'Order accepted. Check Profile for fills.' : 'Confirmed.');
        onResolved?.(result);
      } else if (result.state === 'failed') {
        setNotice('Not submitted. Review the current details before trying again.');
        if (result.refusal) onRefused?.(result);
      }
    } catch {
      if (current()) setNotice('Could not verify this attempt. Check its status before continuing.');
    } finally {
      lock.current = false;
      if (live.current) {
        retry();
        reset(n => n + 1);
        setBusy(false);
      }
    }
  }, [rows, row, error, pending, valid, dispatch, done, intent, verify, onResolved, onRefused, onDetachedReceipt, retry]);

  // One read on recovery or after timeout. A late ID permits a new lookup,
  // never another submission. Leave an explicit status action for ambiguity.
  const lookedUp = useRef<string | null>(null);
  useEffect(() => {
    if (!focused || !pending || error || busy || !row) return;
    const key = JSON.stringify([row.id, row.state, row.orderId, row.transactionId, row.transactionHash]);
    if (lookedUp.current === key) return;
    lookedUp.current = key;
    void run(true);
  }, [focused, pending, error, busy, row, run]);

  return <View style={styles.control}>
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.text}>{notice}</Text>}
    {error ? <CheckAction label="Couldn’t read operations. Retry" onPress={retry} /> :
      !rows ? <Text style={styles.text}>Checking previous attempts…</Text> :
      busy ? <Text accessibilityLiveRegion="polite" style={styles.text}>Checking with Polymarket…</Text> :
      pending ? <>
        <Text style={styles.text}>Pending verification. No repeat submission.</Text>
        <CheckAction label="Check status" onPress={() => void run(true)} />
      </> : done || !dispatch ? null :
      <HoldToConfirm walletHeight={56} walletAlternative eligible={valid && focused} label={label}
        alternativeLabel={label.replace(/^Hold to /, 'Confirm ')} secondaryText={secondaryText}
        intentKey={JSON.stringify([reviewKey, row?.id, row?.state])} resetKey={revision}
        onConfirm={() => void run(false)} />}
  </View>;
}

const styles = StyleSheet.create({
  control: { gap: tokens.spacing.xs, flexShrink: 1 },
  text: { color: semantic.text.primary, fontSize: tokens.fontSize.sm },
  link: { color: tokens.colors.accent, fontWeight: '700', textAlign: 'center' },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: tokens.spacing.sm },
});
