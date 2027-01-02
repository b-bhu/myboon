import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type {
  WalletActivityEvent,
  WalletActivityPage,
  WalletHistorySource,
} from '@myboon/shared/wallet-summary';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { ActionTray } from '@/components/ui/ActionTray';
import {
  activityDays,
  activityHistory,
  activityMonth,
  activityQuery,
  activityReceipt,
  assetName,
  activityTitle,
  feeUnavailable,
  mergeActivityPage,
  monthWindows,
  quantity,
  type ActivityPage,
} from '../wallet-history';
import { Action, s, useWalletRead, type ActivitySchedule } from './WalletRead';

type Props = {
  solana?: string | null;
  evm?: string | null;
  hidden: boolean;
  onClose: () => void;
  activityConcurrency?: number;
};

type ActivityJob = {
  key: string;
  windowEnd: number;
  order: number;
  start: (controller: AbortController) => Promise<void>;
};

class ActivityQueue {
  private readonly waiting: ActivityJob[] = [];
  private readonly running = new Map<string, { job: ActivityJob; controller: AbortController }>();
  private nextOrder = 0;
  private active = !AppState?.currentState || AppState.currentState === 'active';

  constructor(private readonly limit: number) {}

  setActive(active: boolean) {
    this.active = active;
    if (active) {
      this.drain();
      return;
    }
    for (const { job, controller } of this.running.values()) {
      if (controller.signal.aborted) continue;
      // Reserve the original priority immediately, even if cancellation stalls.
      this.waiting.push(job);
      controller.abort();
    }
  }

  private drain() {
    this.waiting.sort((a, b) => b.windowEnd - a.windowEnd || a.order - b.order);
    while (this.active && this.running.size < this.limit && this.waiting.length) {
      const newest = this.waiting[0].windowEnd;
      // A stalled duplicate may yield to a sibling, never to an older window.
      const index = this.waiting.findIndex((job) => job.windowEnd === newest && !this.running.has(job.key));
      if (index < 0) return;
      const [job] = this.waiting.splice(index, 1);
      const controller = new AbortController();
      this.running.set(job.key, { job, controller });
      void job.start(controller);
    }
  }

  readonly forWindow = (to: string): ActivitySchedule => <T,>(
    key: string,
    signal: AbortSignal | null | undefined,
    read: (signal: AbortSignal) => Promise<T>,
  ) => new Promise<T>((resolve, reject) => {
    let transport: AbortController | undefined;
    const cancel = () => {
      const index = this.waiting.indexOf(job);
      if (index >= 0) this.waiting.splice(index, 1);
      transport?.abort();
      signal?.removeEventListener('abort', cancel);
      reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
    };
    const job: ActivityJob = {
      key,
      windowEnd: Date.parse(to),
      order: this.nextOrder++,
      start: async (controller) => {
        transport = controller;
        try {
          const value = await read(controller.signal);
          if (!controller.signal.aborted && !signal?.aborted) resolve(value);
        } catch (error) {
          if (!controller.signal.aborted && !signal?.aborted) reject(error);
        } finally {
          // Cancellation requests do not release capacity until the transport settles.
          this.running.delete(key);
          transport = undefined;
          if (!controller.signal.aborted || signal?.aborted) {
            signal?.removeEventListener('abort', cancel);
          }
          this.drain();
        }
      },
    };
    if (signal?.aborted) {
      cancel();
      return;
    }
    signal?.addEventListener('abort', cancel);
    this.waiting.push(job);
    this.drain();
  });
}
const names = {
  spot: 'Solana',
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
  meteora: 'Meteora',
  polymarket: 'Polymarket',
};
type Window = {
  source: WalletHistorySource;
  address: string;
  from: string;
  to: string;
  id: string;
  schedule: ActivitySchedule;
};
type OnPage = (key: string, page?: WalletActivityPage, cursor?: string) => void;
function Source({
  window: w,
  onPage,
}: {
  window: Window;
  onPage: OnPage;
}) {
  const [cursor, setCursor] = useState<string>();
  const [priorFeeGap, setPriorFeeGap] = useState(false);
  const query = new URLSearchParams({
    [w.source === 'polymarket' ? 'evm' : 'solana']: w.address,
    source: w.source,
    from: w.from,
    to: w.to,
    ...(cursor ? { cursor } : {}),
  });
  const { data, error, loading, retry } = useWalletRead<WalletActivityPage>(
    w.address,
    '/wallet/activity?' + query,
    undefined,
    w.schedule,
  );
  const actionPending = useRef(false);
  useLayoutEffect(() => {
    if (!loading) actionPending.current = false;
  });
  const page = data?.source === w.source && Array.isArray(data.events) ? data : undefined;
  // Later cursors cover different rows. Completing one cannot repair an earlier missing fee.
  const gaps = useMemo(() => {
    const current = page?.gaps ?? [];
    return priorFeeGap && !current.includes(feeUnavailable) ? [...current, feeUnavailable] : current;
  }, [page, priorFeeGap]);
  useEffect(() => {
    if (!page) return;
    const partial = priorFeeGap && page.coverage !== 'unavailable';
    onPage(w.id, partial ? { ...page, gaps, coverage: 'partial' } : page, cursor);
  }, [page, gaps, priorFeeGap, cursor, w.id, onPage]);
  const expired = error === 'CURSOR_EXPIRED';
  const unavailable = error || !page || page.coverage === 'unavailable';
  const restart = expired || (priorFeeGap && page?.coverage === 'complete');
  return (
    <View style={s.row}>
      <Text style={[s.note, { flex: 1 }]}>
        {names[w.source]} · {new Date(w.from).toLocaleDateString()} –{' '}
        {new Date(Date.parse(w.to) - 1).toLocaleDateString()}
        {'\n'}
        {loading
          ? 'Loading…'
          : expired
            ? 'History expired'
            : unavailable
              ? 'Unavailable'
              : gaps.join(' · ') || (page?.coverage === 'complete' ? 'Covered' : 'Incomplete')}
        {cursor && unavailable ? ' · Previous results may be stale' : ''}
        {page?.attribution ? ' · ' + page.attribution : ''}
      </Text>
      {!loading && (restart || unavailable || page.coverage === 'partial') ? (
        <Action
          label={restart ? 'Restart history' : !unavailable && page?.nextCursor ? 'Load more' : 'Retry'}
          onPress={() => {
            if (actionPending.current) return;
            actionPending.current = true;
            if (restart) {
              onPage(w.id);
              setPriorFeeGap(false);
              setCursor(undefined);
            } else if (!unavailable && page?.nextCursor) {
              setPriorFeeGap(w.source === 'spot' && gaps.includes(feeUnavailable));
              setCursor(page.nextCursor);
            } else retry();
          }}
        />
      ) : null}
    </View>
  );
}
function amount(e: WalletActivityEvent, hidden: boolean) {
  return e.legs
    .map((l) => (hidden ? '••••' : quantity(l.deltaRaw, l.decimals, true)) + ' ' + assetName(l.assetKey))
    .join('\n');
}
function Detail({ label, value, selectable = false }: { label: string; value: string; selectable?: boolean }) {
  return (
    <View style={[s.row, s.entry, { justifyContent: 'space-between' }]}>
      <Text style={s.note}>{label}</Text>
      <Text selectable={selectable} style={[s.title, { flexShrink: 1, textAlign: 'right' }]}>
        {value}
      </Text>
    </View>
  );
}
function Receipt({
  receipt,
  hidden,
  close,
  restoreFocusRef,
}: {
  receipt: ReturnType<typeof activityReceipt>;
  hidden: boolean;
  close: () => void;
  restoreFocusRef: React.RefObject<View | null>;
}) {
  const event = receipt?.event;
  return (
    <ActionTray
      visible={!!event}
      title={event ? activityTitle(event) : 'Activity'}
      onDismiss={close}
      restoreFocusRef={restoreFocusRef}
      compact
    >
      {event && receipt ? (
        <View style={[s.panel, { paddingHorizontal: 18 }]}>
          <Text style={s.note}>{new Date(event.at).toLocaleString()}</Text>
          <Detail label="Status" value={event.status} />
          <Detail label="Source" value={event.sources.join(' + ')} />
          {event.legs.length ? (
            <Detail label="Changes" value={amount(event, hidden)} />
          ) : (
            <Text style={s.note}>Exact changes unavailable</Text>
          )}
          {receipt.fee ? <Detail label="Network fee" value={amount(receipt.fee, hidden)} /> : null}
          {receipt.unavailable ? <Text style={s.note}>{feeUnavailable}</Text> : null}
          {event.tx?.trim() ? (
            <Detail label="Transaction" value={hidden ? '••••' : event.tx} selectable={!hidden} />
          ) : null}
          {event.executionId?.trim() ? (
            <Detail label="Event" value={hidden ? '••••' : event.executionId} selectable={!hidden} />
          ) : null}
          {receipt.incomplete ? <Text style={s.note}>History may be incomplete.</Text> : null}
          <Action label="Done" onPress={close} />
        </View>
      ) : null}
    </ActionTray>
  );
}
function Timeline({
  windows,
  onPage,
  events,
  covered,
  filter,
  search,
  clear,
  hidden,
  selected,
  restoreFocusRef,
  onReceiptOpen,
}: {
  windows: Window[];
  onPage: OnPage;
  events: WalletActivityEvent[];
  covered: boolean;
  hidden: boolean;
  filter: string;
  search: string;
  clear: () => void;
  selected: string | null;
  restoreFocusRef: React.RefObject<View | null>;
  onReceiptOpen: (id: string) => void;
}) {
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const results = useRef<ScrollView>(null);
  useLayoutEffect(() => {
    setClosed((old) => (Object.keys(old).length ? {} : old));
    results.current?.scrollTo({ y: 0, animated: false });
  }, [filter, search]);
  const rowsById = useRef(new Map<string, View>());
  const days = useMemo(() => activityDays(events, filter, search, hidden), [events, filter, search, hidden]);
  useLayoutEffect(() => {
    if (selected) restoreFocusRef.current = rowsById.current.get(selected) ?? null;
  });
  const today = new Date(),
    yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  return (
    <>
      <ScrollView
        ref={results}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 17, paddingBottom: 40 }}
        importantForAccessibility={selected ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={!!selected}
      >
        <Text style={s.note}>
          Search covers loaded records only. {covered ? '' : 'History may be incomplete.'}
        </Text>
        {[...days].map(([day, rows]) => (
          <View key={day}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: !closed[day] }}
              style={[s.row, s.entry, { justifyContent: 'space-between', minHeight: 44 }]}
              onPress={() => setClosed((old) => ({ ...old, [day]: !old[day] }))}
            >
              <Text style={s.note}>
                {day === today.toDateString()
                  ? 'Today'
                  : day === yesterday.toDateString()
                    ? 'Yesterday'
                    : day}
              </Text>
              <Text style={s.note}>
                {rows.length} {closed[day] ? '⌄' : '⌃'}
              </Text>
            </Pressable>
            {!closed[day] &&
              rows.map((e) => (
                <Pressable
                  key={e.id}
                  ref={(ref) => {
                    if (ref) rowsById.current.set(e.id, ref as unknown as View);
                    else rowsById.current.delete(e.id);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${activityTitle(e)} · ${e.venue ?? e.sources.join(' · ')} · ${new Date(e.at).toLocaleString()}`}
                  style={[s.row, { minHeight: 68, paddingVertical: 8 }]}
                  onPress={() => {
                    if (e.status === 'confirmed') onReceiptOpen(e.id);
                  }}
                >
                  <View style={{ backgroundColor: color.card, padding: 8, borderRadius: 20 }}>
                    <MaterialIcons
                      name={
                        e.trade || e.kind === 'swap'
                          ? 'swap-horiz'
                          : e.kind === 'transfer'
                            ? 'compare-arrows'
                            : 'receipt-long'
                      }
                      size={20}
                      color={color.gold}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.title}>{activityTitle(e)}</Text>
                    <Text style={s.note}>
                      {e.venue ?? e.sources.join(' · ')} ·{' '}
                      {new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={2}
                    ellipsizeMode="middle"
                    style={[s.body, { textAlign: 'right', maxWidth: '42%' }]}
                  >
                    {amount(e, hidden)}
                  </Text>
                </Pressable>
              ))}
          </View>
        ))}
        {!days.size ? (
          <View style={s.panel}>
            <Text style={s.body}>
              {!windows.length
                ? 'Connect a wallet to see activity.'
                : filter !== 'All' || search
                  ? 'No matching loaded records'
                  : covered
                    ? 'No activity this month'
                    : 'No verified records loaded'}
            </Text>
            {filter !== 'All' || search ? <Action label="Clear filters" onPress={clear} /> : null}
          </View>
        ) : null}
        <View style={s.panel}>
          <Text style={s.title}>Sources</Text>
          {windows.map((w) => (
            <Source key={w.id} window={w} onPage={onPage} />
          ))}
        </View>
      </ScrollView>
    </>
  );
}

function Activity(props: Props & { queue: ActivityQueue }) {
  const insets = useSafeAreaInsets();
  const restoreFocusRef = useRef<View | null>(null);
  const [selected, select] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [finding, find] = useState(false);
  const [filter, setFilter] = useState('All');
  const [month, setMonth] = useState(() => new Date());
  const windows = useMemo(
    () =>
      monthWindows(month).sort((a, b) => Date.parse(b.to) - Date.parse(a.to)).flatMap((period) =>
        (Object.keys(names) as WalletHistorySource[]).flatMap((source) => {
          const address = source === 'polymarket' ? props.evm : props.solana;
          return address
            ? [{ ...period, source, address, id: source + period.from, schedule: props.queue.forWindow(period.to) }]
            : [];
        }),
      ),
    [month, props.solana, props.evm, props.queue],
  );
  const [pages, setPages] = useState<Record<string, ActivityPage>>({});
  const onPage = useCallback<OnPage>((key, page, cursor) => {
    setPages((prev) => {
      const next = { ...prev };
      if (page) next[key] = mergeActivityPage(prev[key], page, cursor);
      else delete next[key];
      return next;
    });
  }, []);
  const history = useMemo(() => activityHistory(Object.values(pages)), [pages]);
  const events = useMemo(() => Array.from(history.rows.values(), (row) => row.event), [history]);
  const covered = windows.length > 0 && windows.every((w) => pages[w.id]?.coverage === 'complete');
  const receipt = activityReceipt(history, selected, windows, pages);
  useLayoutEffect(() => {
    if (!receipt && selected) {
      restoreFocusRef.current = null;
      select(null);
    }
  }, [receipt, selected]);
  const [scrub, preview] = useState(0);
  const touch = useRef<{ start: number; offset: number } | null>(null);
  const now = new Date();
  const forward = (now.getFullYear() - month.getFullYear()) * 12 + now.getMonth() - month.getMonth();
  const shift = (n: number) => new Date(month.getFullYear(), month.getMonth() + Math.min(n, forward), 1);
  const selectMonth = (offset: number) => {
    touch.current = null;
    preview(0);
    if (offset) {
      restoreFocusRef.current = null;
      select(null);
      setPages({});
      setMonth(shift(offset));
    }
  };
  return (
    <Modal
      visible
      onRequestClose={() => {
        if (receipt) select(null);
        else props.onClose();
      }}
      statusBarTranslucent
    >
      <View
        accessibilityViewIsModal
        importantForAccessibility={receipt ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={!!receipt}
        style={{ flex: 1, backgroundColor: color.navy, paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <View style={[s.row, { minHeight: 60, paddingHorizontal: 14 }]}>
          <Pressable
            accessibilityRole="button"
            onPress={props.onClose}
            style={{ flex: 1, paddingVertical: 12 }}
          >
            <Text style={s.link}>‹ Wallet</Text>
          </Pressable>
          <Text accessibilityRole="header" style={[s.title, { fontSize: 20 }]}>
            Activity
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search activity"
            accessibilityState={{ expanded: finding }}
            style={{ flex: 1, alignItems: 'flex-end', paddingVertical: 12 }}
            onPress={() => {
              find(!finding);
              setSearch('');
            }}
          >
            <MaterialIcons name={finding ? 'close' : 'search'} color={color.gold} size={22} />
          </Pressable>
        </View>
        {finding ? (
          <TextInput
            autoFocus
            accessibilityLabel="Search loaded activity"
            value={search}
            onChangeText={setSearch}
            placeholder="Search tokens, apps or months"
            placeholderTextColor={color.dim}
            style={[s.body, s.action, { padding: 10, marginHorizontal: 16, borderRadius: 14 }]}
          />
        ) : null}
        <View style={[s.row, { padding: 12, borderBottomWidth: 1, borderColor: color.border }]}>
          {['All', 'Trades', 'Transfers'].map((f) => (
            <Pressable
              key={f}
              accessibilityRole="button"
              accessibilityState={{ selected: filter === f }}
              style={{
                flex: 1,
                alignItems: 'center',
                paddingVertical: 10,
                borderRadius: 22,
                backgroundColor: f === filter ? color.card : 'transparent',
              }}
              onPress={() => setFilter(f)}
            >
              <Text style={f === filter ? s.link : s.note}>{f}</Text>
            </Pressable>
          ))}
        </View>
        <View style={[s.row, { paddingHorizontal: 16, paddingVertical: 6 }]}>
          <Pressable
            accessibilityLabel="Previous month"
            accessibilityRole="button"
            onPress={() => selectMonth(-1)}
            style={{ padding: 10 }}
          >
            <MaterialIcons name="chevron-left" size={22} color={color.gold} />
          </Pressable>
          <View
            style={{ flex: 1, paddingVertical: 10 }}
            onStartShouldSetResponder={() => true}
            onResponderGrant={(e) => {
              touch.current = { start: e.nativeEvent.pageX, offset: 0 };
            }}
            onResponderMove={(e) => {
              if (!touch.current) return;
              touch.current.offset = Math.min(forward, Math.round((touch.current.start - e.nativeEvent.pageX) / 50));
              preview(touch.current.offset);
            }}
            onResponderTerminate={() => selectMonth(0)}
            onResponderRelease={() => selectMonth(touch.current?.offset ?? 0)}
          >
            <Text style={[s.title, { textAlign: 'center' }]}>
              {activityMonth(shift(scrub))}
            </Text>
          </View>
          <Pressable
            disabled={!forward}
            accessibilityLabel="Next month"
            accessibilityRole="button"
            onPress={() => selectMonth(1)}
            style={{ padding: 10 }}
          >
            <MaterialIcons name="chevron-right" size={22} color={forward ? color.gold : color.dim} />
          </Pressable>
        </View>
        <Timeline
          key={`${props.solana}|${props.evm}|${month.getTime()}`}
          windows={windows}
          events={events}
          onPage={onPage}
          hidden={props.hidden}
          covered={covered}
          search={activityQuery(search)}
          filter={filter}
          clear={() => {
            setSearch('');
            setFilter('All');
          }}
          selected={selected}
          restoreFocusRef={restoreFocusRef}
          onReceiptOpen={select}
        />
      </View>
      <Receipt
        receipt={receipt}
        hidden={props.hidden}
        close={() => select(null)}
        restoreFocusRef={restoreFocusRef}
      />
    </Modal>
  );
}
export function WalletActivity(props: Props) {
  // Keep unsettled transports counted across owner and month remounts.
  const [queue] = useState(() => {
    const limit = props.activityConcurrency ?? 3;
    return new ActivityQueue(Number.isSafeInteger(limit) && limit > 0 ? limit : 3);
  });
  useLayoutEffect(() => {
    const subscription = AppState?.addEventListener?.('change', (state) => queue.setActive(state === 'active'));
    queue.setActive(!AppState?.currentState || AppState.currentState === 'active');
    return () => {
      queue.setActive(false);
      subscription?.remove();
    };
  }, [queue]);
  const close = () => {
    queue.setActive(false);
    props.onClose();
  };
  return <Activity key={[props.solana, props.evm].join('|')} {...props} queue={queue} onClose={close} />;
}
