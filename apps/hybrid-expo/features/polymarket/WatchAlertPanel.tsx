import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { semantic, tokens } from '@/theme';
import { WatchAction } from './WatchSave';
import {
  alertText, digits, fresh, listenAlerts, loadAlerts, removeAlert, reviewAlert, sameSubject, sameWindow, saveAlert, unit,
  type AlertKind, type AlertLedger, type AlertSubject, type Reading,
} from './watchAlerts';
import { readAlertContract, watchAlertQuotes, type AlertContract, type Input } from './watchAlertFeeds';
import type { WatchSave } from './watchlistState';

export function useAlertList(wallet: string | null) {
  const [data, set] = useState<AlertLedger>();
  const [failed, fail] = useState(false);
  const [attempt, update] = useState(0);
  const [busy, lock] = useState(false);
  useFocusEffect(useCallback(() => {
    if (!wallet) return;
    void attempt;
    let generation = 0;
    const refresh = () => {
      const id = ++generation;
      void loadAlerts(AsyncStorage, wallet).then(state => {
        if (generation === id) { set(state); fail(false); }
      }).catch(() => { if (generation === id) fail(true); });
    };
    refresh();
    const stop = listenAlerts(wallet, refresh);
    return () => { generation++; stop(); };
  }, [wallet, attempt]));
  const retry = () => { fail(false); update(n => n + 1); };
  return { data, failed, retry, busy, lock };
}

type List = ReturnType<typeof useAlertList>;

export function AlertDirectory({ list, items, edit }: {
  list: List; items?: WatchSave[]; edit: (row: AlertSubject) => void;
}) {
  const alerts = list.data?.alerts ?? [];
  const saves = items?.filter(row => row.kind === 'outcome' &&
    !alerts.some(a => a.target.marketId === row.target.marketId)) ?? [];
  return <>
    <Text style={s.meta}>Alerts are checked only while MyBoon is active. Removing a save keeps its alert.</Text>
    {list.failed ? <WatchAction label="Couldn’t load alerts. Retry" press={list.retry} />
      : !list.data ? <ActivityIndicator accessibilityLabel="Loading alerts" color={tokens.colors.accent} /> : null}
    {list.data && !list.failed && !alerts.length && !saves.length &&
      <Text style={s.text}>Save an outcome to track its probability or a fixed round’s price.</Text>}
    {alerts.map(a => <Pressable accessibilityRole="button" key={a.id} onPress={() => edit(a)} style={s.link}>
      <Text style={s.text}>{a.question}</Text>
      <Text style={s.action}>{alertText(a)}</Text>
      <Text style={s.meta}>{a.ended === 'reached' ? 'Reached' : a.ended || (a.cutoff != null && a.cutoff <= Date.now())
        ? 'Ended' : 'Edit alert'}</Text>
    </Pressable>)}
    {!!saves.length && <Text style={s.text} accessibilityRole="header">Set an alert</Text>}
    {saves.map(row => row.kind === 'outcome' && <WatchAction key={row.target.marketId}
      label={row.question + '   ' + row.label} press={() => edit(row)} />)}
  </>;
}

function useReading(subject: AlertSubject, kind: AlertKind) {
  const { client, tradingAddress } = usePolymarketWallet();
  const secure = client?.account.wallet.toLowerCase() === tradingAddress?.toLowerCase() ? client : null;
  const [contract, setContract] = useState<AlertContract>();
  const [sample, set] = useState<Reading | null>(null);
  const [failed, fail] = useState(false);
  const [rev, retry] = useState(0);
  const [now, tick] = useState(Date.now);
  const latest = useRef<Reading | null>(null);
  useFocusEffect(useCallback(() => {
    void rev;
    let stop: (() => void) | undefined;
    function publish(value: Reading | null) { latest.current = value; set(value); tick(Date.now()); }
    function start() {
      const controller = new AbortController();
      const { signal } = controller;
      const timer = setInterval(() => tick(Date.now()), 1000);
      let cancel: (() => void) | undefined;
      let delay: ReturnType<typeof setTimeout>;
      let input: Input | undefined;
      async function refresh() {
        try {
          const next = await readAlertContract(subject, signal);
          if (signal.aborted) return;
          setContract(next);
          fail(false);
          if (next.status !== 'open' || (kind === 'price' && !next.round?.source)) {
            cancel?.();
            input = undefined;
            publish(null);
          } else if (input && sameWindow(input.contract.round, next.round) && input.contract.cutoff === next.cutoff) {
            input.contract = next;
          } else {
            cancel?.();
            publish(null);
            input = { subject, contract: next, kind };
            cancel = watchAlertQuotes([input], secure, (_, sample, closed) => {
              if (!signal.aborted) {
                if (closed) setContract(c => c && { ...c, status: 'closed' });
                publish(closed ? null : sample);
              }
            });
          }
        } catch {
          if (signal.aborted) return;
          cancel?.();
          input = undefined;
          publish(null);
          fail(true);
        }
        delay = setTimeout(refresh, 15_000);
      }
      publish(null);
      void refresh();
      return () => { controller.abort(); cancel?.(); clearTimeout(delay); clearInterval(timer); publish(null); };
    }
    function sync(state: string) {
      if (state === 'active') stop ??= start();
      else { stop?.(); stop = undefined; }
    }
    const subscription = AppState.addEventListener('change', sync);
    sync(AppState.currentState);
    return () => { subscription.remove(); stop?.(); };
  }, [subject, kind, secure, rev]));
  const valid = (r: Reading | null) => r && r.kind === kind && sameSubject(r, subject) ? r : null;
  const current = valid(sample);
  return { contract, sample: fresh(current, now) ? current : null, failed,
    missingAccount: contract?.round?.source === 'chainlink' && !secure,
    retry: () => { fail(false); retry(n => n + 1); }, latest: () => valid(latest.current) };
}

export function AlertEditor({ initial, wallet, list, dismiss, reviewBack }: {
  initial: AlertSubject; wallet: string; list: List; dismiss: () => void; reviewBack: RefObject<(() => boolean) | null>;
}) {
  const old = list.data?.alerts.find(a => a.target.marketId === initial.target.marketId);
  const [subject, choose] = useState<AlertSubject>(old ?? initial);
  const [kind, mode] = useState<AlertKind>(old?.kind ?? 'probability');
  const [raw, input] = useState(old && !old.ended ? String(old.level) : '');
  const [message, error] = useState('');
  const [review, show] = useState<{ above: boolean; replace: string; level: number }>();
  const { sample, failed, retry, contract, latest, missingAccount } = useReading(subject, kind);
  const mounted = useRef(true);
  const saving = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    reviewBack.current = () => {
      if (saving.current) return true;
      if (!review) return false;
      show(undefined);
      return true;
    };
    return () => { reviewBack.current = null; mounted.current = false; };
  }, [reviewBack, review]);

  async function submit(remove = false) {
    if (saving.current || !list.data || list.failed) return;
    error('');
    try {
      const reading = latest();
      if (!remove) {
        const next = reviewAlert(raw, reading, old, Date.now());
        if (old && (old.id !== review?.replace || review.above !== next.above)) {
          show({ ...next, replace: old.id });
          return;
        }
        if (!old && review) { show(undefined); throw Error('The previous alert changed. Review again.'); }
      }
      saving.current = true;
      list.lock(true);
      const changed = remove && old ? await removeAlert(AsyncStorage, wallet, old.id)
        : await saveAlert(AsyncStorage, wallet, raw, reading!, {
          above: review?.above ?? Number(raw) > reading!.value, replace: review?.replace,
        }, () => mounted.current && latest() === reading);
      if (mounted.current) {
        if (changed) dismiss();
        else error('The reading changed. Review again.');
      }
    } catch (e) {
      if (mounted.current) error(saving.current ? 'Couldn’t update alerts. Try again.' : (e as Error).message);
    } finally {
      if (saving.current) list.lock(false);
      saving.current = false;
    }
  }

  const price = kind === 'price';
  const closed = contract?.status === 'closed' || (contract?.cutoff != null && contract.cutoff <= Date.now());
  const unavailable = list.busy || list.failed || !list.data;
  const change = (next: AlertSubject, kind: AlertKind) => {
    choose(next); mode(kind); input(''); error(''); show(undefined);
  };
  return <>
    <Text accessibilityRole="header" style={s.text}>{subject.question}</Text>
    <Text style={s.meta}>One alert for this {initial.target.roundSlug ? 'round' : 'market'}. Checked only while MyBoon is active.</Text>
    {old && <Text style={s.meta}>Previous alert   {alertText(old)}</Text>}
    {list.failed && <WatchAction label="Couldn’t load alerts. Retry" press={list.retry} />}
    {!review && <View style={s.row} accessibilityRole="tablist">
      {contract?.sides.map(side => <Tab key={side.target.assetId} label={side.label} disabled={list.busy}
        selected={!price && sameSubject(side, subject)} press={() => change(side, 'probability')} />)}
      {contract?.round && <Tab label="Price" selected={price} disabled={list.busy} press={() => change(subject, 'price')} />}
    </View>}
    {contract?.round && <Text style={s.meta}>{contract.round.asset}   Ends {new Date(contract.round.end).toUTCString()}</Text>}
    {failed ? <Text style={s.meta}>Couldn’t verify this market. Monitoring paused.</Text>
      : !contract ? <ActivityIndicator accessibilityLabel="Checking market" color={tokens.colors.accent} />
      : closed ? <Text style={s.meta}>This market has closed.</Text>
      : sample ? <Text style={s.text}>{price ? sample.round?.source === 'binance' ? 'Binance' : 'Chainlink' : subject.label}
        {' now ' + unit(sample, sample.value)}</Text>
      : price && missingAccount ? <Text style={s.meta}>Chainlink prices need a connected Polymarket account. Try a probability alert.</Text>
      : <Text style={s.meta}>{price ? 'No fresh verified reference. Try a probability alert.'
        : 'Waiting for a fresh market price.'}</Text>}
    {!sample && (failed || (contract && !closed)) && <WatchAction label="Retry reading" press={retry} />}
    {!closed && (review ? <>
      <Text style={s.text}>Replace with {price ? 'price' : subject.label} {review.above ? 'at or above' : 'at or below'}
        {' ' + unit({ kind, round: contract?.round }, review.level)}?</Text>
      <WatchAction label="Change target" disabled={list.busy} press={() => show(undefined)} />
    </> : <>
      <Text style={s.meta}>{price ? 'Target price' : 'Target probability in percent'}</Text>
      <TextInput accessibilityLabel={price ? 'Reference price' : 'Probability'} style={s.input}
        keyboardType={price ? 'decimal-pad' : 'number-pad'} value={raw} editable={!list.busy}
        placeholder={price && contract?.round ? (0).toFixed(digits(contract.round.asset)) : '1 to 99'}
        placeholderTextColor={semantic.text.dim} maxLength={18}
        onChangeText={text => { input(text); error(''); }} />
      {sample && raw && Number(raw) > 0 && Number(raw) !== sample.value ?
        <Text style={s.meta}>{Number(raw) > sample.value ? 'At or above' : 'At or below'} the target</Text> : null}
    </>)}
    {!!message && <Text style={s.meta} accessibilityRole="alert">{message}</Text>}
    {!closed && <WatchAction label={review ? 'Replace alert' : old ? 'Review replacement' : 'Save alert'}
      disabled={unavailable || !sample} press={() => void submit()} />}
    {old && <WatchAction label="Remove alert" disabled={unavailable} press={() => void submit(true)} />}
  </>;
}

function Tab({ label, selected, press, disabled }: {
  label: string; selected: boolean; press: () => void; disabled: boolean;
}) {
  return <Pressable accessibilityRole="tab" accessibilityLabel={label} style={s.link} onPress={press}
    accessibilityState={{ selected, disabled }} disabled={disabled}>
    <Text style={selected ? s.action : s.text}>{label}</Text>
  </Pressable>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: tokens.spacing.lg },
  link: { minHeight: 44, justifyContent: 'center', gap: tokens.spacing.xs },
  input: { minHeight: 48, padding: tokens.spacing.sm, color: semantic.text.primary, backgroundColor: tokens.colors.walletCore,
    fontSize: tokens.fontSize.lg, borderRadius: tokens.radius.sm },
  action: { fontWeight: '700', color: tokens.colors.accent, fontSize: tokens.fontSize.md },
  text: { color: semantic.text.primary, fontSize: tokens.fontSize.md },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.sm },
});
