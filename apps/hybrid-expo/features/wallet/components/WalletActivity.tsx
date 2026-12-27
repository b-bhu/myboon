import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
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
  activityMonth,
  activityQuery,
  assetName,
  activityTitle,
  matchingFee,
  mergeHistory,
  monthWindows,
  quantity,
} from '../wallet-history';
import { Action, s, useWalletRead } from './WalletRead';

type Props = { solana?: string | null; evm?: string | null; hidden: boolean; onClose: () => void };
const names = {
  spot: 'Solana',
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
  meteora: 'Meteora',
  polymarket: 'Polymarket',
};
type Window = { source: WalletHistorySource; address: string; from: string; to: string; id: string };
function Source({
  window: w,
  onPage,
}: {
  window: Window;
  onPage: (key: string, page?: WalletActivityPage) => void;
}) {
  const [cursor, setCursor] = useState<string>();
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
  );
  const page = data?.source === w.source && Array.isArray(data.events) ? data : undefined;
  useEffect(() => {
    if (page) onPage(w.id, page);
  }, [page, w.id, onPage]);
  const expired = error === 'CURSOR_EXPIRED';
  const unavailable = error || !page || page.coverage === 'unavailable';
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
              : page.gaps.join(' · ') || 'Covered'}
        {cursor && unavailable ? ' · Previous results may be stale' : ''}
        {page?.attribution ? ' · ' + page.attribution : ''}
      </Text>
      {!loading && (unavailable || page.coverage === 'partial') ? (
        <Action
          label={expired ? 'Restart history' : page?.nextCursor ? 'Load more' : 'Retry'}
          onPress={() => {
            if (expired) {
              onPage(w.id);
              setCursor(undefined);
            } else if (page?.nextCursor) setCursor(page.nextCursor);
            else retry();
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
type ReceiptState = { event: WalletActivityEvent; events: WalletActivityEvent[] };
function Receipt({
  receipt,
  hidden,
  close,
  restoreFocusRef,
}: {
  receipt: ReceiptState | null;
  hidden: boolean;
  close: () => void;
  restoreFocusRef: React.RefObject<View | null>;
}) {
  const event = receipt?.event;
  const fee = event ? matchingFee(event, receipt.events) : undefined;
  return (
    <ActionTray
      visible={!!event}
      title={event ? activityTitle(event) : 'Activity'}
      onDismiss={close}
      restoreFocusRef={restoreFocusRef}
      compact
    >
      {event ? (
        <View style={s.panel}>
          <Text style={s.title}>
            {event.status} · {event.sources.join(' + ')}
          </Text>
          <Text style={s.note}>{new Date(event.at).toLocaleString()}</Text>
          {event.legs.length ? (
            <Text style={s.title}>{amount(event, hidden)}</Text>
          ) : (
            <Text style={s.note}>Exact changes unavailable</Text>
          )}
          {fee ? <Text style={s.body}>Network fee · {amount(fee, hidden)}</Text> : null}
          {event.tx ? (
            <Text selectable style={s.note}>
              Transaction{'\n'}
              {hidden ? '••••' : event.tx}
            </Text>
          ) : null}
          {event.executionId ? (
            <Text selectable style={s.note}>
              Event{'\n'}
              {hidden ? '••••' : event.executionId}
            </Text>
          ) : null}
          <Action label="Done" onPress={close} />
        </View>
      ) : null}
    </ActionTray>
  );
}
function Timeline({
  month,
  filter,
  search,
  clear,
  solana,
  evm,
  hidden,
  receiptOpen,
  onReceiptOpen,
}: Props & {
  month: Date;
  filter: string;
  search: string;
  clear: () => void;
  receiptOpen: boolean;
  onReceiptOpen: (
    event: WalletActivityEvent,
    events: WalletActivityEvent[],
    restoreFocusRef: React.RefObject<View | null>,
  ) => void;
}) {
  const windows = useMemo(
    () =>
      monthWindows(month).flatMap((period) =>
        (Object.keys(names) as WalletHistorySource[]).flatMap((source) => {
          const address = source === 'polymarket' ? evm : solana;
          return address ? [{ ...period, source, address, id: source + period.from }] : [];
        }),
      ),
    [month, solana, evm],
  );
  const [pages, setPages] = useState<Record<string, WalletActivityPage>>({});
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const results = useRef<ScrollView>(null);
  useLayoutEffect(() => {
    setClosed((old) => (Object.keys(old).length ? {} : old));
    results.current?.scrollTo({ y: 0, animated: false });
  }, [filter, search]);
  const rowsById = useRef(new Map<string, View>());
  const receiptOrigin = useRef<View | null>(null);
  const onPage = useMemo(
    () => (key: string, page?: WalletActivityPage) =>
      setPages((prev) => {
        const next = { ...prev };
        if (!page) delete next[key];
        else next[key] = { ...page, events: mergeHistory(prev[key]?.events ?? [], page.events) };
        return next;
      }),
    [],
  );
  const events = useMemo(() => Object.values(pages).flatMap((p) => p.events), [pages]);
  const days = useMemo(() => activityDays(events, filter, search, hidden), [events, filter, search, hidden]);
  const today = new Date(),
    yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const covered = windows.length > 0 && windows.every((w) => pages[w.id]?.coverage === 'complete');
  return (
    <>
      <ScrollView
        ref={results}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 17, paddingBottom: 40 }}
        importantForAccessibility={receiptOpen ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={receiptOpen}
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
                    if (e.status === 'confirmed') {
                      receiptOrigin.current = rowsById.current.get(e.id) ?? null;
                      onReceiptOpen(e, events, receiptOrigin);
                    }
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

function Activity(props: Props) {
  const insets = useSafeAreaInsets();
  const restoreFocusRef = useRef<View | null>(null);
  const [receipt, setReceipt] = useState<ReceiptState | null>(null);
  const openReceipt = useCallback(
    (event: WalletActivityEvent, events: WalletActivityEvent[], originRef: React.RefObject<View | null>) => {
      restoreFocusRef.current = originRef.current;
      setReceipt({ event, events });
    },
    [],
  );
  const [search, setSearch] = useState('');
  const [finding, find] = useState(false);
  const [filter, setFilter] = useState('All');
  const [month, setMonth] = useState(() => new Date());
  const [scrub, preview] = useState(0);
  const touch = useRef<{ start: number; offset: number } | null>(null);
  const now = new Date();
  const forward = (now.getFullYear() - month.getFullYear()) * 12 + now.getMonth() - month.getMonth();
  const shift = (n: number) => new Date(month.getFullYear(), month.getMonth() + Math.min(n, forward), 1);
  const selectMonth = (offset: number) => {
    touch.current = null;
    preview(0);
    if (offset) setMonth(shift(offset));
  };
  return (
    <Modal
      visible
      onRequestClose={() => {
        if (receipt) setReceipt(null);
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
          {...props}
          key={`${props.solana}|${props.evm}|${month.getTime()}`}
          month={month}
          search={activityQuery(search)}
          filter={filter}
          clear={() => {
            setSearch('');
            setFilter('All');
          }}
          receiptOpen={!!receipt}
          onReceiptOpen={openReceipt}
        />
      </View>
      <Receipt
        receipt={receipt}
        hidden={props.hidden}
        close={() => setReceipt(null)}
        restoreFocusRef={restoreFocusRef}
      />
    </Modal>
  );
}
export function WalletActivity(props: Props) {
  return <Activity key={[props.solana, props.evm].join('|')} {...props} />;
}
