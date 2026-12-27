import { useLayoutEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { AmountKeypad } from '@/components/ui/AmountInput';
import { useWallet } from '@/hooks/useWallet';
import { checkExitSetup } from './exitSetup';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { PHOENIX_API_PATH } from '../phoenix.api';
import { call, client, tradeConnection } from '../trade/client';
import {
  DeliveryUnknown,
  finalizedUpdates,
  signAndDispatch,
  type Envelope,
  type Sign,
} from '../trade/execution';
import { decimal, units, percent, indicative } from '../trade/draft';
import {
  exitAction,
  priceInput,
  switchInput,
  typeInput,
  existing,
  request,
  validate,
  verifyBuild,
  matches,
  type ExitFields,
} from './exits';
import { gross, rows, markAt, type Position, type Markets } from './model';
import type { Account } from './contract';
import { Action, Note, s, usd, usePalette } from './ui';

type Props = {
  p: Position;
  current?: Position;
  owner: string;
  markets: Markets;
  now: number;
  blocked: boolean;
  dismiss: (submitted: boolean) => void;
};
export function ExitSheet({ p, current, owner, markets, now, blocked, dismiss }: Props) {
  const c = usePalette(),
    wallet = useWallet(),
    insets = useSafeAreaInsets(),
    { height, fontScale } = useWindowDimensions();
  const [inputs, set] = useState(() => ({ tp: priceInput(existing(p).tp), sl: priceInput(existing(p).sl) }));
  const fields = { tp: inputs.tp.price, sl: inputs.sl.price };
  const tick = p.tick ?? 0n;
  const invalidInput = [inputs.tp, inputs.sl].some((i) => i.value && !units(i.price));
  const [pad, focus] = useState<keyof ExitFields | null>(null);
  const replace = useRef(false),
    locked = useRef(false),
    active = useRef(false);
  const [stage, progress] = useState(''),
    [error, fail] = useState(''),
    [result, finish] = useState('');
  const busy = !!stage;
  const frozen = busy || !!result;
  const mark = markAt(markets.get(p.symbol), now);
  const price = mark && !mark.stale ? mark.value : null;
  const remove = !inputs.tp.value && !inputs.sl.value;
  const signedIn = wallet.address === owner && !!wallet.signTransaction;
  useLayoutEffect(() => {
    active.current = signedIn;
    return () => {
      active.current = false;
    };
  }, [owner, signedIn, wallet.sessionKey]);
  const [rent, setRent] = useState<string | null>(null);
  const [setupError, report] = useState('');
  const [attempt, retry] = useState(0);
  useLayoutEffect(() => {
    const ctrl = new AbortController();
    const url =
      resolveApiBaseUrl() +
      PHOENIX_API_PATH +
      '/v2/accounts/' +
      encodeURIComponent(owner) +
      '/exit-setup/' +
      p.child;
    setRent(null);
    report('');
    void checkExitSetup(owner, p.child, ctrl.signal, () =>
      fetchWithTimeout(url, {
        signal: ctrl.signal,
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-store' },
      }),
    ).then(
      (amount) => {
        if (!ctrl.signal.aborted && amount !== undefined) setRent(amount);
      },
      (error: Error) => {
        if (!ctrl.signal.aborted) report(error.message);
      },
    );
    return () => ctrl.abort();
  }, [owner, p.child, attempt]);
  const issue =
    !current?.tick && current
      ? 'Updating market price…'
      : !matches(p, current, existing(p))
        ? 'Position changed. Close and refresh.'
        : !signedIn
          ? 'Connect your signing wallet.'
          : blocked || wallet.isPreparing
            ? 'Checking your account…'
            : invalidInput
              ? 'Enter a valid trigger.'
              : validate(p, fields, price);
  const action = exitAction(existing(p), { tp: inputs.tp.value, sl: inputs.sl.value });
  const gate = issue || (rent === null ? setupError || 'Checking setup…' : '');
  const body = request(owner, p, fields, rent ?? '');
  function change(field: keyof ExitFields, value: string, overwrite = false) {
    if (frozen || value.length > 40) return;
    fail('');
    set((old) => ({ ...old, [field]: typeInput(old[field], value, field, p.long, price, tick, overwrite) }));
  }
  function keypad(key: string) {
    if (!pad) return;
    const overwrite = replace.current && key !== 'backspace';
    const raw = overwrite ? '' : inputs[pad].value;
    replace.current = false;
    if (key === 'decimal' && raw.includes('.')) return;
    change(
      pad,
      key === 'backspace' ? raw.slice(0, -1) : key === 'decimal' ? (raw || '0') + '.' : raw + key,
      overwrite,
    );
  }
  async function save() {
    if (locked.current || gate || frozen || !active.current) return;
    locked.current = true;
    focus(null);
    fail('');
    progress('Preparing TP/SL…');
    let signature = '';
    try {
      const built = await call<Envelope & Parameters<typeof verifyBuild>[1]>('exits', body);
      verifyBuild(body, built);
      progress('Confirm in your wallet');
      const rpc = tradeConnection(wallet.connection);
      await signAndDispatch(
        built,
        owner,
        rpc,
        wallet.signTransaction as Sign,
        () => active.current,
        async () => {},
        (sig) => {
          signature = sig;
          progress('Checking TP/SL…');
        },
      ).catch((error) => {
        if (!(error instanceof DeliveryUnknown)) throw error;
      });
      const api = client(owner, p.symbol);
      for await (const state of finalizedUpdates(
        rpc,
        built.expiry,
        () => api.read(signature),
        () => active.current,
      )) {
        if (state.authority !== owner || state.traderPdaIndex !== 0) break;
        if (state.confirmation === 'failed') {
          finish('Update failed. Close and check your position.');
          return;
        }
        if (state.confirmation !== 'finalized' || state.pending) continue;
        const account = state as unknown as Account;
        const updated = rows(account.accounts ?? [], markets).positions.find((row) => row.key === p.key);
        if (matches(p, updated, fields)) {
          finish('TP/SL updated');
          return;
        }
      }
      finish('TP/SL not confirmed. Check your position before trying again.');
    } catch (e) {
      if (signature) finish('Confirmation unavailable. Check your position before trying again.');
      else fail(e instanceof Error ? e.message : 'Unable to update TP/SL.');
    } finally {
      locked.current = false;
      progress('');
    }
  }
  const leave = () => {
    if (!locked.current) dismiss(!!result || !!error);
  };
  const qty = p.quantity ?? 0n;
  return (
    <Modal transparent animationType="slide" onRequestClose={leave}>
      <GestureHandlerRootView
        style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#00151eaa', paddingTop: insets.top }}
      >
        <Pressable accessibilityLabel="Dismiss TP/SL" style={{ flex: 1 }} onPress={leave} disabled={busy} />
        <View
          style={{
            maxHeight: '95%',
            backgroundColor: c.inset,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            padding: 16,
            paddingBottom: Math.max(16, insets.bottom),
            gap: 10,
          }}
        >
          <View
            style={{ alignSelf: 'center', width: 44, height: 4, borderRadius: 4, backgroundColor: c.muted }}
          />
          <View style={s.line}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text accessibilityRole="header" style={[s.bold, { fontSize: 19, color: c.text }]}>
                Take profit &amp; stop loss
              </Text>
              <Note>
                {p.symbol}-PERP {p.child ? 'Isolated' : 'Cross'} {p.long ? 'long' : 'short'}
              </Note>
            </View>
            <Action label="Close" disabled={busy} onPress={leave} />
          </View>
          <ScrollView
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ gap: 10 }}
            keyboardShouldPersistTaps="handled"
          >
            <View style={s.line}>
              <Note>Mark price</Note>
              <Text style={[s.bold, { color: c.text }]}>{usd(mark?.value ?? null, false, true)}</Text>
            </View>
            <View style={{ flexDirection: fontScale > 1.3 ? 'column' : 'row', gap: 10 }}>
              {(['tp', 'sl'] as const).map((k) => {
                const label = k === 'tp' ? 'Take profit' : 'Stop loss';
                const input = inputs[k];
                const pct = percent(input.price, indicative(mark?.value, tick));
                const valid =
                  !input.value ||
                  !!(
                    units(input.price) &&
                    (price === null ||
                      ((k === 'tp') === p.long ? Number(input.price) > price : Number(input.price) < price))
                  );
                const preview = !input.value
                  ? '—'
                  : !valid
                    ? 'Check trigger'
                    : input.unit === '%'
                      ? usd(input.price, false, true)
                      : pct
                        ? Number(Number(pct).toPrecision(6)) + '%'
                        : '—';
                return (
                  <View
                    key={k}
                    style={{ flexGrow: 1, flexBasis: fontScale > 1.3 ? 'auto' : 0, minWidth: 0, gap: 4 }}
                  >
                    <Note>{label}</Note>
                    <View
                      style={[
                        s.row,
                        {
                          gap: 2,
                          borderWidth: 1,
                          borderColor: pad === k ? c.gold : c.bg,
                          backgroundColor: c.bg,
                          borderRadius: 10,
                          padding: 3,
                        },
                      ]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={label + ' ' + input.value + ' ' + input.unit}
                        style={{ flex: 1, minHeight: 40, justifyContent: 'center', paddingHorizontal: 4 }}
                        disabled={frozen}
                        onPress={() => {
                          replace.current = true;
                          focus(k);
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          style={[s.bold, { color: input.value ? c.text : c.muted }]}
                        >
                          {input.value
                            ? input.unit === '%' && input.value.length > 10 && pad !== k
                              ? String(Number(Number(input.value).toPrecision(6)))
                              : input.value
                            : '0.00'}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={label + ' unit ' + input.unit}
                        disabled={frozen || (input.unit === '$' && (!valid || !price))}
                        style={{
                          width: 36,
                          minHeight: 36,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: c.card,
                          borderRadius: 8,
                        }}
                        onPress={() => {
                          fail('');
                          replace.current = true;
                          set((old) => ({ ...old, [k]: switchInput(old[k], price, tick) }));
                        }}
                      >
                        <Text style={[s.bold, { color: c.gold }]}>{input.unit}</Text>
                      </Pressable>
                    </View>
                    <View style={[s.row, { minHeight: 30, gap: 4 }]}>
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        style={[s.label, { flex: 1, color: k === 'tp' ? c.gain : c.loss }]}
                      >
                        {preview}
                      </Text>
                      {!!input.value && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={'Clear ' + label.toLowerCase()}
                          disabled={frozen}
                          hitSlop={5}
                          style={{ paddingVertical: 7 }}
                          onPress={() => change(k, '')}
                        >
                          <Text style={[s.label, { color: c.gold }]}>Clear</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
            {!pad && (
              <>
                <View style={s.line}>
                  <Note>Position size</Note>
                  <Text style={[s.label, { color: c.text }]}>
                    {decimal(qty < 0n ? -qty : qty)} {p.symbol}
                  </Text>
                </View>
                {(['tp', 'sl'] as const).map((k) => {
                  const value = units(fields[k]) ? gross(p, units(fields[k])) : null;
                  return (
                    <View key={k} style={s.line}>
                      <Note>Gross P&amp;L at {k.toUpperCase()}</Note>
                      <Text
                        style={[
                          s.label,
                          {
                            color: value == null ? c.muted : value > 0 ? c.gain : value < 0 ? c.loss : c.text,
                          },
                        ]}
                      >
                        {value === null ? 'Unset' : usd(value, true)}
                      </Text>
                    </View>
                  );
                })}
                {!!existing(p).sl && !inputs.sl.value && !!inputs.tp.value && (
                  <Text style={[s.label, { color: c.gold }]}>Saving will remove your stop loss.</Text>
                )}
                {!remove && rent && rent !== '0' && (
                  <Note>One-time account rent: {decimal(BigInt(rent) * 1000000000n)} SOL</Note>
                )}
              </>
            )}
          </ScrollView>
          {pad ? (
            <>
              <View style={s.line}>
                <Note>
                  {pad === 'tp' ? 'Take profit' : 'Stop loss'}
                  {inputs[pad].unit === '%'
                    ? ' % from ' + usd(inputs[pad].reference || price, false, true)
                    : ' price in USD'}
                </Note>
                <Action label="Done" onPress={() => focus(null)} />
              </View>
              <AmountKeypad walletHeight={height} onKey={keypad} disabled={false} />
            </>
          ) : result ? (
            <View style={s.line}>
              <View style={{ flex: 1 }}>
                <Note>{result}</Note>
              </View>
              <Action label="Done" onPress={leave} />
            </View>
          ) : (
            <>
              {!!setupError && <Action label="Retry setup" onPress={() => retry((n) => n + 1)} />}
              {!!error && <Text style={[s.label, { color: c.loss }]}>{error}</Text>}
              <HoldToConfirm
                label={stage || 'Hold to ' + action}
                secondaryText={busy || error ? undefined : gate || undefined}
                busy={busy}
                eligible={!gate && !busy}
                actionColor={remove ? c.loss : c.gold}
                intentKey={JSON.stringify([body, gate, stage])}
                onConfirm={() => void save()}
                holdOnly
              />
            </>
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
