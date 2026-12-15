import { MarketCredit } from '@/components/MarketCredit';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FEED_COLORS as c } from '../feed.constants';
import type { WalletActivity, WalletActivityResult } from '../wallet-activity.types';

type Transfer = NonNullable<WalletActivityResult['transfers']>[number];
type StreamState = NonNullable<WalletActivityResult['streams']>['trades'];
const previewSize = 3;
const short = (address: string) => address.slice(0, 4) + '…' + address.slice(-4);
const timestamp = (iso: string) => new Date(iso).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

function quantity(amount: number | null) {
  if (amount === null) return 'Amount unknown';
  if (amount > 0 && amount < 0.0001) return amount.toExponential(2);
  return amount.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 4 });
}

function Toggle({ expanded, onPress, label }: { expanded: boolean; onPress: () => void; label: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onPress}
      style={({ pressed }) => [s.toggle, pressed && { backgroundColor: c.cardActive }]}>
      <Text style={s.link}>{label}</Text>
    </Pressable>
  );
}

function Stream({ title, rows, state, unit }: {
  title: 'Trades' | 'Transfers';
  rows: (WalletActivity | Transfer)[];
  state: StreamState;
  unit: (mint: string) => string;
}) {
  const [expanded, setExpanded] = useState(false);
  const newest = [...rows].sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  const name = title.toLowerCase();
  return (
    <View>
      <Text accessibilityRole="header" style={s.title}>{title}{state === 'ready' ? '' : ' · ' + state}</Text>
      {!rows.length && state === 'ready' && <Text style={s.meta}>No matching {name} in this sample</Text>}
      {!rows.length && state === 'partial' && <Text style={s.meta}>No {name} returned · Coverage is incomplete</Text>}
      {(expanded ? newest : newest.slice(0, previewSize)).map(row => {
        const trade = 'action' in row;
        const action = trade ? (row.action === 'buy' ? 'Buy' : 'Sell') : (row.direction === 'in' ? 'Received' : 'Sent');
        const token = trade ? row.tokenSymbol : unit(row.mint);
        const wallet = trade ? row.walletAddress : row.wallet;
        return (
          <View key={row.id} style={s.entry} accessible>
            <View style={s.line}>
              <Text style={s.text}>{action}</Text>
              <Text style={s.amount}>{quantity(row.amount)} {token}</Text>
            </View>
            <View style={s.line}>
              <Text style={s.meta}>{short(wallet)}</Text>
              <Text style={s.meta}>{timestamp(row.observedAt)}</Text>
            </View>
          </View>
        );
      })}
      {rows.length > previewSize && (
        <Toggle expanded={expanded} onPress={() => setExpanded(!expanded)}
          label={expanded ? 'Show fewer ' + name : 'Show all ' + rows.length + ' ' + name} />
      )}
    </View>
  );
}

function Selection({ data, unit }: { data: WalletActivityResult; unit: (mint: string) => string }) {
  const [expanded, setExpanded] = useState(false);
  const reasons = new Map<string, Set<string>>();
  function add(wallet: string, reason: string) {
    const group = reasons.get(wallet) ?? new Set<string>();
    group.add(reason);
    reasons.set(wallet, group);
  }
  for (const { wallet, role, seed } of data.provenance ?? []) {
    add(wallet, unit(seed) + ' ' + role);
  }
  for (const trade of data.activities) {
    for (const label of trade.walletLabels) {
      add(trade.walletAddress, trade.classificationToken.symbol + ' · ' + (label === 'kol' ? 'KOL' : 'Smart trader'));
    }
  }
  if (!reasons.size) return null;
  return (
    <View>
      <Toggle expanded={expanded} onPress={() => setExpanded(!expanded)}
        label={expanded ? 'Hide selection details' : 'Why these wallets?'} />
      {expanded && Array.from(reasons, ([wallet, group]) => (
        <View key={wallet} style={s.entry}>
          <Text selectable style={s.text}>{short(wallet)}</Text>
          <Text style={s.meta}>{Array.from(group).join(' · ')}</Text>
        </View>
      ))}
    </View>
  );
}

const gapLabels = new Map([
  ['stale_seeds', 'Token sample is out of date'],
  ['unavailable_seeds', 'Token sample unavailable'],
  ['incomplete_sample', 'Some wallets could not be sampled'],
  ['rate_limited', 'Request limit reached'],
  ['stale_stream', 'Outdated activity excluded'],
  ['incomplete_history', 'Some history is missing'],
  ['invalid_event', 'Unverified events excluded'],
  ['upstream_error', 'Provider request failed'],
]);

function Coverage({ data }: { data: WalletActivityResult }) {
  const { from, to } = data.coverage;
  const labels = new Set(data.gaps?.map(code => gapLabels.get(code) ?? 'Other coverage gaps'));
  return (
    <>
      {from && to && (
        <Text style={s.meta}>
          {data.status === 'unavailable' ? 'Requested window' : 'Sample window'} · {timestamp(from)} – {timestamp(to)}
        </Text>
      )}
      {data.status !== 'unavailable' && data.fetchedAt && <Text style={s.meta}>As of {timestamp(data.fetchedAt)}</Text>}
      {labels.size > 0 && <Text style={s.text}>{Array.from(labels).join(' · ')}</Text>}
    </>
  );
}

function count(name: string, size: number, state: StreamState) {
  if (state === 'unavailable') return name + 's unavailable';
  if (!size && state === 'partial') return name + 's incomplete';
  return size + ' ' + name + (size === 1 ? '' : 's') + (state === 'partial' ? ' (partial)' : '');
}

export function WalletRows({ data }: { data: WalletActivityResult }) {
  if (data.status === 'unavailable') return (
    <View style={s.summary}>
      <Text style={s.title}>Wallet activity unavailable</Text>
      <Coverage data={data} />
      <MarketCredit style={s.meta} sources={data.source === 'birdeye' ? 'Birdeye' : 'coingecko'} />
    </View>
  );
  const { walletCount, lookbackDays, tokens } = data.coverage;
  const unit = (mint: string) => tokens.find(t => t.address === mint)?.symbol ?? short(mint);
  const trades = data.streams?.trades ?? (data.partial ? 'partial' : 'ready');
  const transfers = data.streams?.transfers;
  return (
    <>
      <View style={s.summary}>
        <Text style={s.title}>
          {walletCount || 'No'} sampled wallet{walletCount === 1 ? '' : 's'} · {lookbackDays} days
        </Text>
        {(data.stale || data.partial) && (
          <Text style={s.text}>{[data.stale && 'Stale sample', data.partial && 'Coverage is incomplete'].filter(Boolean).join(' · ')}</Text>
        )}
        {walletCount > 0 && (
          <Text style={s.text}>
            {count('trade', data.activities.length, trades)}
            {transfers && data.transfers ? ' · ' + count('transfer', data.transfers.length, transfers) : ''}
          </Text>
        )}
        <Coverage data={data} />
      </View>
      {walletCount > 0 && (
        <>
          <Stream title="Trades" rows={data.activities} state={trades} unit={unit} />
          {data.transfers && transfers && <Stream title="Transfers" rows={data.transfers} state={transfers} unit={unit} />}
        </>
      )}
      <Selection data={data} unit={unit} />
      <MarketCredit style={s.meta} sources={data.source === 'birdeye' ? 'Birdeye' : 'coingecko'} />
    </>
  );
}

const s = StyleSheet.create({
  summary: { backgroundColor: c.cardDeep, borderRadius: 12, padding: 12, gap: 4 },
  title: { color: c.text, fontSize: 15, fontWeight: '600', paddingBottom: 4 },
  text: { color: c.text, fontSize: 14, flexShrink: 1 },
  amount: { color: c.text, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1 },
  meta: { color: c.textDim, fontSize: 13, flexShrink: 1 },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 4, alignItems: 'baseline' },
  entry: { paddingVertical: 8, gap: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.borderSoft },
  toggle: { minHeight: 48, justifyContent: 'center' },
  link: { color: c.accent, fontSize: 14, fontWeight: '600' },
});
