import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import { useAccessDraft } from './AccessDraftSheet';
import { SaveButton } from './WatchSave';
import { MarketRules, TicketRules, useRuleEvidence } from './MarketRules';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, findNodeHandle, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { formatUsdCompact } from '@/lib/format';
import { useOddsFormat } from '@/hooks/useOddsFormat';
import { formatPreviewOdds } from './previewOdds';
import { semantic, tokens } from '@/theme';
import type { PublicStatus } from './catalog/matchBrowser';
import type { BinaryDetail } from './catalog/details';
import { binarySelection } from './catalog/selection';
import type { OddsRange } from './catalog/oddsAdapter';
import type { OddsAsset } from './catalog/selectionHistory';
import { OddsHistory } from './components/OddsHistory';
import { OrderbookView } from './components/OrderbookView';
import { OrderComposerSheet } from './components/OrderComposerSheet';
import { buildExecutableBuyQuote } from './orderbookQuote';
import type { PolymarketInspectionTarget } from './polymarket.navigation';
import { usePolymarketMarketStream } from './usePolymarketMarketStream';
import { OwnedPicks } from './position/OwnedPicks';

type Props = {
  detail: BinaryDetail;
  read: 'loading' | 'failed' | 'ready';
  retry: () => void;
  attempt: number;
  row?: { label: string; selected: boolean; onInspect: () => void;
    publicStatus?: PublicStatus;
    canPreview?: boolean;
    winners?: OddsAsset[];
    onPreview?: (target: PolymarketInspectionTarget, price: number | null) => void; onReconnect?: () => void };
};

function percent(value: number) {
  return Number((value * 100).toFixed(2));
}

const preview = { blocking: true, title: 'Preview only', message: 'You can review this pick. No order will be placed.' };

export function BinaryQuestion({ detail, read, retry, attempt, row }: Props) {
  const openDraft = useAccessDraft();
  const { format } = useOddsFormat();
  const [panel, setPanel] = useState<'Chart' | 'Order book'>('Chart');
  const [side, setSide] = useState(detail.initial);
  const [range, setRange] = useState<OddsRange>('1D');
  const [comparing, compare] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [broken, setBroken] = useState<string | null>();
  const [draft, setDraft] = useState<(PolymarketInspectionTarget & { expectedPrice: number }) | null>(null);
  const [amount, setAmount] = useState('0');
  const buttons = useRef<Record<string, View | null>>({});
  const [, refreshClock] = useState(0);
  const now = Date.now();
  const { deadline, conditionId } = detail;
  // A quiet book must not keep its action open past the deadline.
  useEffect(() => {
    if (deadline == null || deadline <= now) return;
    const timer = setTimeout(() => refreshClock(n => n + 1), Math.min(deadline - now, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [deadline, now]);
  useFocusEffect(useCallback(() => () => setDraft(null), []));

  const ids = detail.outcomes.flatMap(o => o.target ? [o.target.assetId] : []);
  const stream = usePolymarketMarketStream(ids, {
    conditionId: conditionId ?? undefined, refreshKey: attempt,
    enabled: read === 'ready' && !detail.resolved && !detail.closed && (deadline == null || deadline > now),
  });
  const interrupted = useRef(false);
  const onReconnect = row?.onReconnect;
  useEffect(() => {
    if (stream.status === 'degraded') interrupted.current = true;
    if (stream.status === 'live' && interrupted.current) {
      interrupted.current = false;
      onReconnect?.();
    }
  }, [stream.status, onReconnect]);
  const evidence = useRuleEvidence(detail.rules, expanded && (!row || row.selected));
  const { status: bookStatus, verified, outcomes } = binarySelection(detail, stream, now);
  const status = evidence.status === 'Open' ? bookStatus : evidence.status;
  // A locked preview makes the order book inactive, but says nothing
  // about the public market. Never override a newer close or resolution.
  const displayStatus = row?.publicStatus && (
    (evidence.status === 'Open' && (bookStatus === 'Open' || bookStatus === 'Suspended')) ||
    (row.publicStatus === 'Unknown' && status === 'Suspended' && !detail.rules.active)
  ) ? row.publicStatus : status;
  const rulesLabel = row ? 'Market rules' : 'How this settles';
  const inspected = outcomes.find(o => o.side === side)!;
  const expandedRow = !row || row.selected;
  const picked = draft && read === 'ready' && evidence.allow(now) && outcomes.find(o => o.target?.assetId === draft.assetId &&
    o.target.conditionId === draft.conditionId && o.target.version === draft.version && o.side === draft.side && o.price != null);
  const quote = picked && buildExecutableBuyQuote(picked.book, Number(amount));
  const close = useCallback(() => {
    setDraft(null);
    if (!draft) return;
    const button = buttons.current[draft.assetId];
    requestAnimationFrame(() => {
      button?.focus();
      const tag = findNodeHandle(button);
      if (tag != null) AccessibilityInfo.setAccessibilityFocus(tag);
    });
  }, [draft]);
  useEffect(() => {
    if (draft && !picked) close();
  }, [draft, picked, close]);
  const issue = read === 'failed' ? 'Refresh failed. Showing the last available question.'
    : read === 'loading' ? 'Refreshing market…'
    : !verified ? 'Outcome identifiers unavailable.'
    : status !== 'Open' ? null
    : stream.status === 'degraded' ? 'Prices are stale. Buy prices are unavailable.'
    : stream.status !== 'live' ? 'Checking prices…'
    : !inspected.book ? 'Order book unavailable.'
    : !inspected.book.asks.length ? 'No asks available for ' + inspected.label + '.' : null;
  const sides = outcomes.flatMap((o, i) => o.target ? [{
    ...o.target, label: o.label, color: i === 0 ? semantic.sentiment.positive : semantic.sentiment.negative,
    live: status === 'Open', timing: detail,
  }] : []);
  const winners = row?.winners?.some(o => o.assetId === inspected.target?.assetId) ? row.winners : undefined;
  const comparison = winners ?? sides;
  const compared = comparing && comparison.length > 1;
  const available = read === 'ready' && stream.status !== 'degraded' &&
    (status !== 'Open' || stream.status === 'live');
  const odds = outcomes.map(o => formatPreviewOdds(available ? o.probability : null, format, 2, ''));
  const descriptions = odds.map(value => value
    ? value + (format === 'probability' ? ' chance' : '') : 'Chance unavailable');
  const rowStatus = status === 'Open' && row?.canPreview !== false && odds[0]
    ? odds[0] + ' ' + outcomes[0].label : displayStatus;
  return (
    <View style={[styles.body, row && styles.ladder]}>
      {row && (
        <Pressable style={styles.link} onPress={row.onInspect} accessibilityRole="button"
          accessibilityLabel={'Inspect ' + detail.question} accessibilityValue={{ text: rowStatus }}
          accessibilityState={{ expanded: row.selected }}>
          <View style={[styles.row, styles.ladderHeader]}>
            <Text style={[styles.flex, styles.label, row.selected && styles.highlight]}>{row.label}</Text>
            <Text style={[styles.status, styles.ladderStatus]}>{rowStatus}</Text>
            <MaterialIcons name={row.selected ? 'expand-less' : 'expand-more'} size={20} color={semantic.text.dim} />
          </View>
          {row.label !== detail.question && <Text style={styles.meta}>{detail.question}</Text>}
          {!expandedRow && deadline != null && <Text style={styles.meta}>{new Date(deadline).toUTCString()}</Text>}
          {!expandedRow && read === 'ready' && issue && <Text style={styles.meta}>{issue}</Text>}
        </Pressable>
      )}
      {expandedRow && <>
      <View style={styles.row}>
        {detail.image && detail.image !== broken
          ? <Image style={styles.image} source={{ uri: detail.image }} onError={() => setBroken(detail.image)} />
          : <View style={[styles.image, styles.center]}>
              <MaterialIcons name="help-outline" size={26} color={semantic.text.dim} />
            </View>}
        <View style={styles.flex}>
          <Text style={styles.meta}>{detail.category || 'Category unavailable'}</Text>
          <Text style={styles.status} accessibilityLiveRegion="polite">{displayStatus}</Text>
        </View>
        {inspected.target && <SaveButton selection={{
          target: inspected.target, label: inspected.label, title: detail.eventTitle || detail.question,
          category: detail.watchCategory || detail.category || 'Other', question: detail.question,
          probability: read === 'ready' && stream.status !== 'degraded' ? inspected.probability : null,
        }} />}
      </View>
      {!row && <Text accessibilityRole="header" style={styles.question}>{detail.question}</Text>}
      <View style={styles.metadata}>
        <Text style={styles.meta}>{deadline != null ? 'Deadline ' + new Date(deadline).toUTCString() : 'Deadline unavailable'}</Text>
        <Text style={styles.meta}>{detail.volume == null ? 'Volume unavailable' :
          'Volume ' + (detail.volume === 0 ? '$0' : formatUsdCompact(detail.volume))}</Text>
      </View>

      <View style={styles.row} accessibilityRole="tablist">
        {(['Chart', 'Order book'] as const).map(name => (
          <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name}
            accessibilityState={{ selected: name === panel }} onPress={() => setPanel(name)}
            style={[styles.tab, panel === name && styles.active]}>
            <Text style={styles.label}>{name}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.row} accessibilityRole="tablist">
        {outcomes.map((o, i) => (
          <Pressable key={o.side} accessibilityRole="tab" accessibilityState={{ selected: o.side === side }}
            accessibilityLabel={'Inspect ' + o.label} accessibilityValue={{ text: descriptions[i] }}
            onPress={() => { compare(false); setSide(o.side); }}
            style={[styles.tab, o.side === side && styles.selected]}>
            <Text style={styles.label}>{o.label}</Text>
            <Text style={[styles.probability, { color: i === 0 ? semantic.sentiment.positive : semantic.sentiment.negative }]}>
              {descriptions[i]}
            </Text>
          </Pressable>
        ))}
      </View>
      {panel === 'Chart' ? (
        <>
          {comparison.length > 1 && <Pressable accessibilityRole="button" style={styles.link}
            accessibilityLabel="Compare sides" accessibilityState={{ selected: compared }} onPress={() => compare(!compared)}>
            <Text style={styles.status}>{compared ? 'Show ' + inspected.label : winners ? 'Compare match winners' : 'Compare sides'}</Text>
          </Pressable>}
          {inspected.target ? <OddsHistory assets={compared ? comparison : sides.filter(o => o.assetId === inspected.target!.assetId)}
            stream={compared && winners ? undefined : stream} attempt={attempt} range={range} onRange={setRange} />
            : <Text style={styles.meta}>No verified history for this side.</Text>}
        </>
      ) : <OrderbookView book={inspected.book} selected={inspected.target ?? undefined}
        loading={read === 'loading' || stream.status === 'connecting'} failed={read === 'failed'}
        stale={stream.status === 'degraded'} retry={retry} />}

      {!!issue && <Text accessibilityLiveRegion="polite" style={styles.meta}>{issue}</Text>}
      {read !== 'loading' && (issue || status !== 'Open') && (
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh market" style={styles.link} onPress={retry}>
          <Text style={styles.status}>Refresh market</Text>
        </Pressable>
      )}
      </>}
      {evidence.read === 'failed' && !expanded && <Pressable accessibilityRole="button" style={styles.link}
        accessibilityLabel="Retry resolution" onPress={evidence.retry}>
        <Text style={styles.status}>Couldn’t verify resolution. Retry</Text>
      </Pressable>}
      {status === 'Open' && row?.canPreview !== false && <View style={styles.row}>
        {outcomes.map((o, i) => {
          const limitOnly = o.resting && !!(row?.onPreview || openDraft);
          const eligible = read === 'ready' && evidence.allow(now) && (o.price != null || limitOnly) && !!o.target;
          const price = !eligible ? 'Unavailable' : limitOnly ? 'Limit' : percent(o.price!) + '¢';
          const label = 'Buy ' + o.label;
          return (
            <Pressable key={o.side} accessibilityRole="button"
              accessibilityLabel={label + ' ' + price + (row ? ' for ' + detail.question : '')}
              accessibilityState={{ disabled: !eligible }} disabled={!eligible}
              ref={node => { if (o.target) buttons.current[o.target.assetId] = node; }}
              onPress={() => {
                if (!eligible || !o.target || !evidence.allow(Date.now()) || (deadline != null && Date.now() >= deadline)) return;
                if (row?.onPreview) {
                  row.onPreview(o.target, o.price);
                  return;
                }
                if (openDraft) {
                  const button = buttons.current[o.target.assetId];
                  openDraft({
                    target: o.target, side: i === 0 ? 'yes' : 'no', label: o.label,
                    rules: detail.rules,
                    price: o.price, question: detail.question, cutoff: deadline,
                    onDismiss: () => requestAnimationFrame(() => {
                      const handle = findNodeHandle(button);
                      if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
                    }),
                  });
                  return;
                }
                setAmount('0');
                setDraft({ ...o.target, expectedPrice: o.price! });
              }}
              style={[styles.tab, styles.buy, eligible && (i === 0 ? styles.yes : styles.no)]}>
              <Text style={[styles.label, eligible && styles.dark]}>{label}</Text>
              <Text style={[styles.label, eligible && styles.dark]}>{price}</Text>
            </Pressable>
          );
        })}
      </View>}
      {expandedRow && verified && <OwnedPicks targets={outcomes.flatMap(o => o.target ? [o.target] : [])} />}
      {expandedRow && <Pressable accessibilityRole="button" accessibilityLabel={rulesLabel}
        accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={[styles.row, styles.link]}>
        <Text style={[styles.label, styles.flex]}>{rulesLabel}</Text>
        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={22} color={semantic.text.dim} />
      </Pressable>}
      {expandedRow && expanded && <MarketRules evidence={evidence} stale={read !== 'ready'} />}
      {picked && quote && (
        <OrderComposerSheet visible side={picked === outcomes[0] ? 'yes' : 'no'} pickLabel={picked.label}
          rules={<TicketRules rules={detail.rules} />}
          selectedDepth={{ assetId: draft.assetId, conditionId: draft.conditionId, expectedPrice: draft.expectedPrice, book: picked.book }}
          question={detail.question} currentPrice={picked.price} amount={amount} onAmountChange={setAmount}
          executableAvgPrice={quote.executable ? quote.averagePrice : null} minimumOrderSize={picked.book?.minOrderSize}
          availableCash={null} guardrail={preview} onClose={close} onConfirm={() => {}} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  ladder: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted, paddingVertical: 12 },
  ladderHeader: { flexWrap: 'wrap' },
  ladderStatus: { maxWidth: '45%' },
  highlight: { color: semantic.text.accentDim },
  body: { gap: tokens.spacing.md, paddingBottom: tokens.spacing.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: tokens.spacing.sm },
  flex: { flex: 1 },
  image: { width: 44, height: 44, borderRadius: tokens.radius.md, backgroundColor: semantic.background.lift },
  center: { alignItems: 'center', justifyContent: 'center' },
  question: { color: semantic.text.primary, fontWeight: '700', fontSize: tokens.fontSize.lg },
  metadata: { gap: tokens.spacing.xs, paddingBottom: tokens.spacing.md },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
  status: { color: semantic.text.accentDim, fontSize: tokens.fontSize.md, fontWeight: '600' },
  label: { fontSize: tokens.fontSize.md, color: semantic.text.primary, fontWeight: '700' },
  probability: { fontSize: tokens.fontSize.md, marginTop: tokens.spacing.xs },
  tab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: tokens.radius.md,
    paddingVertical: tokens.spacing.sm, paddingHorizontal: tokens.spacing.xs },
  selected: { backgroundColor: semantic.background.lift },
  active: { backgroundColor: tokens.colors.primary },
  link: { minHeight: 44, justifyContent: 'center' },
  buy: { backgroundColor: semantic.background.surface, minHeight: 56 },
  yes: { backgroundColor: semantic.sentiment.positive },
  no: { backgroundColor: semantic.sentiment.negative },
  dark: { color: tokens.colors.walletCore },
});
