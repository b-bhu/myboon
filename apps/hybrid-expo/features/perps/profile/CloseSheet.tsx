import { useCallback, useEffect, useLayoutEffect, useReducer, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import StretchSlider from '@/components/ui/StretchSlider';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import { useWallet } from '@/hooks/useWallet';
import { fetchPhoenixMarket } from '../phoenix.api';
import { client, tradeConnection } from '../trade/client';
import { decimal, grid, initial, units, type Market } from '../trade/draft';
import type { Sign } from '../trade/execution';
import type { Snapshot } from '../trade/review';
import { Session } from '../trade/session';
import { gross, type Listing, type Position } from './model';
import { Action, Note, s, usd, usePalette } from './ui';

type Props = { p: Position; listing: Listing; onVerified: (snapshot: Snapshot) => void; dismiss: () => void };
const shortcuts = [25, 50, 75, 100].map((value) => ({ value, label: value + '%' }));

export function CloseSheet({ p, listing, dismiss, onVerified }: Props) {
  const wallet = useWallet(),
    c = usePalette(),
    insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [market, setMarket] = useState<Market>();
  const [error, fail] = useState('');
  const route = listing.route,
    id = listing.id;
  useEffect(() => {
    const ac = new AbortController();
    if (!route) {
      fail('Market unavailable');
      return;
    }
    void fetchPhoenixMarket(route, ac.signal)
      .then((m) => {
        if (ac.signal.aborted) return;
        if (
          !m.tradeable ||
          !m.metadata.marketPubkey ||
          'phoenix:' + m.metadata.marketPubkey !== id ||
          m.venueSymbol !== p.symbol ||
          m.symbol.toUpperCase() !== route ||
          !grid(m)
        )
          throw Error();
        setMarket(m);
      })
      .catch(() => {
        if (!ac.signal.aborted) fail('Cannot verify this market. Refresh Profile.');
      });
    return () => ac.abort();
  }, [route, id, p.symbol]);
  const leave = () => {
    if (!busy) dismiss();
  };
  return (
    <Modal transparent animationType="slide" onRequestClose={leave}>
      <GestureHandlerRootView
        style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#00151eaa', paddingTop: insets.top }}
      >
        <Pressable accessibilityLabel="Dismiss" disabled={busy} onPress={leave} style={{ flex: 1 }} />
        <View
          style={{
            maxHeight: '94%',
            backgroundColor: c.inset,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            padding: 16,
            paddingBottom: Math.max(16, insets.bottom),
            gap: 12,
          }}
        >
          <View style={s.line}>
            <View style={{ flex: 1 }}>
              <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', color: c.text }}>
                Close position
              </Text>
              <Note>
                {p.long ? 'Long' : 'Short'} {p.symbol}-PERP ({p.child ? 'Isolated' : 'Cross'}) at market
              </Note>
            </View>
            <Action label="Dismiss" disabled={busy} onPress={leave} />
          </View>
          {!wallet.address || wallet.isPreparing || !wallet.signTransaction ? (
            <Note>Connect a signing wallet to close.</Note>
          ) : market ? (
            <CloseTicket
              onVerified={onVerified}
              p={p}
              market={market}
              setBusy={setBusy}
              wallet={wallet}
              dismiss={leave}
            />
          ) : (
            <Note>{error || 'Loading market…'}</Note>
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
function CloseTicket({
  p,
  market,
  setBusy,
  wallet,
  dismiss,
  onVerified,
}: {
  onVerified: Props['onVerified'];
  dismiss: () => void;
  p: Position;
  market: Market;
  setBusy: (v: boolean) => void;
  wallet: ReturnType<typeof useWallet>;
}) {
  const c = usePalette();
  const [session] = useState(
    () =>
      new Session(
        market,
        wallet.address!,
        client(wallet.address!, p.symbol),
        tradeConnection(wallet.connection),
        wallet.signTransaction as Sign,
        true,
      ),
  );
  const [, render] = useReducer((n) => n + 1, 0);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [sliding, slide] = useState(false);
  const count = BigInt(p.positionLots),
    total = count < 0n ? -count : count,
    lot = grid(market)!.lot;
  const change = useCallback(
    (percent: number) => {
      const lots = Number((total * BigInt(percent)) / 100n);
      session.edit({
        ...initial(market),
        orderType: 'market',
        marginMode: p.child ? 'isolated' : 'cross',
        side: p.long ? 'short' : 'long',
        closing: {
          percent,
          lots,
          sequence: p.sequence,
          positionLots: p.positionLots,
          subaccountIndex: p.child,
        },
      });
    },
    [market, p, session, total],
  );
  useLayoutEffect(() => {
    const stop = session.start(render);
    change(100);
    const listener = AppState.addEventListener('change', (state) => {
      setActive(state === 'active');
      if (state !== 'active') session.interrupt();
    });
    return () => {
      listener.remove();
      stop();
    };
  }, [session, change]);
  const { draft, stage, quote, error, notice, outcome, remainingLots } = session.state;
  const verified = session.state.closeSnapshot;
  useLayoutEffect(() => {
    if (verified) onVerified(verified);
  }, [verified, onVerified]);
  const locked = stage === 'signing' || stage === 'building';
  useLayoutEffect(() => setBusy(locked), [locked, setBusy]);
  const terms = quote;
  const percent = draft.closing?.percent ?? 100;
  const lots = BigInt(draft.closing?.lots ?? 0);
  const estimate = terms
    ? gross({ ...p, quantity: (p.long ? lots : -lots) * lot }, units(terms.reference))
    : null;
  const eligible = active && !sliding && stage === 'ready';
  function row(label: string, value: string) {
    return (
      <View style={s.line}>
        <Note>{label}</Note>
        <Text style={{ flexShrink: 1, color: c.text, textAlign: 'right', fontWeight: '600' }}>{value}</Text>
      </View>
    );
  }
  const pending = outcome === 'sending' || outcome === 'confirming';
  const progress =
    outcome === 'sending'
      ? 'Sending close order…'
      : outcome === 'confirming'
        ? 'Checking remaining position…'
        : stage === 'building'
          ? 'Preparing market close…'
          : stage === 'signing'
            ? 'Confirm in your wallet'
            : null;
  if (outcome && !pending) {
    const remaining = remainingLots === undefined ? null : BigInt(remainingLots);
    const title =
      outcome === 'failed'
        ? 'Close failed'
        : outcome === 'unknown' || remaining === null
          ? 'Close not confirmed'
          : remaining === 0n
            ? 'Position closed'
            : remaining === total
              ? 'Position unchanged'
              : remaining === total - lots
                ? 'Position reduced'
                : 'Partially closed';
    return (
      <View style={{ gap: 12 }}>
        <Text style={[s.bold, { color: c.text, fontSize: 19 }]}>{title}</Text>
        {remaining !== null &&
          row(
            outcome === 'unknown' ? 'Last reported size' : 'Remaining position',
            decimal(remaining * lot) + ' ' + p.symbol,
          )}
        {!!error && <Note>{error}</Note>}
        {outcome === 'unknown' && <Note>Check Positions and History before trying again.</Note>}
        <Action label="Done" onPress={dismiss} />
      </View>
    );
  }
  return (
    <>
      <ScrollView scrollEnabled={!sliding} contentContainerStyle={{ gap: 12 }}>
        {draft.closing && (
          <>
            <StretchSlider
              compactLabel="Close"
              min={1}
              max={100}
              step={1}
              value={percent}
              formatLabel={(v) => v + '%'}
              disabled={locked || pending}
              onStart={() => slide(true)}
              onEnd={() => slide(false)}
              onCancel={() => slide(false)}
              onChange={change}
            />
            <View style={s.line}>
              {shortcuts.map((x) => (
                <Pressable
                  key={x.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: percent === x.value }}
                  disabled={locked || pending}
                  onPress={() => change(x.value)}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 10,
                    minHeight: 40,
                    backgroundColor: percent === x.value ? c.border : c.card,
                  }}
                >
                  <Text style={{ color: percent === x.value ? c.accent : c.text, fontWeight: '600' }}>
                    {x.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            {row('Close size', decimal(lots * lot) + ' ' + p.symbol)}
            {row('Remaining if filled', decimal((total - lots) * lot) + ' ' + p.symbol)}
            {row('Est. gross P&L', usd(estimate, true))}
            {row('Est. trading fees', usd(terms?.totalFeeUsd ?? null))}
          </>
        )}
        {!pending && !!(notice || error) && <Note>{notice || error}</Note>}
        {!pending && stage === 'blocked' && (
          <Action label="Check position" onPress={() => void session.refresh()} />
        )}
      </ScrollView>
      {draft.closing && (
        <HoldToConfirm
          label={progress || 'Hold to close ' + percent + '%'}
          secondaryText={
            progress
              ? undefined
              : stage === 'loading'
                ? 'Checking account…'
                : decimal(lots * lot) + ' ' + p.symbol + ' at market'
          }
          actionColor={c.loss}
          intentKey={JSON.stringify([session.state.revision, stage, active, sliding])}
          eligible={eligible}
          holdOnly
          busy={locked || pending}
          onConfirm={() => {
            if (eligible) void session.hold();
          }}
        />
      )}
    </>
  );
}
