import { useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { semantic, tokens } from '@/theme';
import {
  lifecycle, readResolution, refreshRules, resolutionAllowsEntry, settlement, type ContractRules,
} from './catalog/marketRules';

type Read = {
  key: string;
  rules: ContractRules;
  checkedEvent: boolean;
  resolution: Awaited<ReturnType<typeof readResolution>>;
  current: () => boolean;
  at: number;
  status: 'loading' | 'failed' | 'ready';
};

export function useRuleEvidence(original: ContractRules, expanded: boolean) {
  const [snapshot, set] = useState<Read>();
  const [attempt, retry] = useState(0);
  const request = useRef<AbortController | null>(null);
  const key = original.key;
  const same = snapshot?.key === key ? snapshot : undefined;
  // An identity change hides previous evidence synchronously. Untouched
  // rows need only a status read. A disclosure that found a stricter
  // market state must not revert to the old row when it collapses.
  useFocusedAppStateInterval(async current => {
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    const { signal } = next;
    const checkedEvent = expanded || !!same?.checkedEvent;
    const initial = { key, current, checkedEvent, at: Date.now(), rules: same?.rules ?? original, resolution: null };
    if (!same?.current()) set({ ...initial, status: 'loading' });
    try {
      const [rules, resolution] = await Promise.all([
        checkedEvent ? refreshRules(original, signal) : original, readResolution(original, signal),
      ]);
      if (current() && !signal.aborted) set({ ...initial, rules, resolution, status: 'ready' });
    } catch {
      if (current() && !signal.aborted) set({ ...initial, status: 'failed' });
    }
  }, 30_000, { runImmediately: true, resetKey: JSON.stringify([key, expanded, attempt, original.active, original.cutoff,
    original.final, original.closed, original.uma, original.gameFinished]) });

  const read = same?.status ?? 'loading';
  const rules = same?.checkedEvent ? same.rules : original;
  const resolution = same?.resolution ?? null;
  const now = Date.now();
  const status = lifecycle(rules, resolution, now);
  const allow = (at: number) => !!same && same.status === 'ready' && same.current() && at >= same.at && at - same.at < 60_000 &&
    resolutionAllowsEntry(original, resolution, at) && resolutionAllowsEntry(rules, resolution, at);
  return { rules, resolution, status, read, allow, retry: () => retry(n => n + 1), ...settlement(rules, resolution) };
}

function time(t: number | null) {
  return t == null ? 'Unavailable' : new Date(t).toUTCString().replace('GMT', 'UTC');
}

export function MarketRules({ evidence, stale = false }: {
  evidence: ReturnType<typeof useRuleEvidence>; stale?: boolean;
}) {
  const { rules, read, status, resolution, payouts, expected, resolvedAt } = evidence;
  const [failed, setFailed] = useState<string>();
  const { source } = rules;
  const provenance = rules.parentSource ? 'Event resolution source' : 'Market resolution source';
  const link = source?.href;
  return <View style={s.body}>
    <Text selectable accessibilityRole="header" style={s.label}>{rules.question}</Text>
    {stale && <Text style={s.note}>Market information may be out of date.</Text>}
    {read === 'loading' && <ActivityIndicator accessibilityLabel="Checking resolution" color={tokens.colors.accent} />}
    {read === 'failed' && <>
      <Text accessibilityLiveRegion="polite" style={s.note}>Couldn’t refresh the evidence. Last known rules shown.</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Retry evidence" style={s.action} onPress={evidence.retry}>
        <Text style={s.link}>Retry evidence</Text>
      </Pressable>
    </>}
    <Text style={s.note}>{rules.parentTerms ? 'Event rules' : 'Market rules'}</Text>
    <Text selectable style={s.terms}>{rules.terms || 'Rules unavailable.'}</Text>
    {resolution?.questionRulesUpdated && <Text style={s.note}>The original rules have been updated.</Text>}
    <Text style={s.note}>{provenance}</Text>
    {link ? <Pressable accessibilityRole="link" accessibilityLabel={'Open ' + link} style={s.action}
      onPress={async () => {
        setFailed(undefined);
        try { await Linking.openURL(link); } catch { setFailed(link); }
      }}>
      <Text style={s.link}>{link}</Text>
      {failed === link && <Text style={s.note}>Couldn’t open this source. Tap to retry.</Text>}
    </Pressable> : <Text selectable style={s.terms}>{source?.text || 'Resolution source unavailable.'}</Text>}
    <Text style={s.note}>{rules.fast ? 'Observation starts' : 'Event start'}   {time(rules.start)}</Text>
    {rules.fast && <>
      <Text style={s.note}>Observation ends   {time(rules.windowEnd)}</Text>
      <Text style={s.note}>Polymarket price to beat   {rules.target ?? 'Unavailable'}</Text>
    </>}
    <Text style={s.note}>Trading cutoff   {time(rules.cutoff)}</Text>
    {rules.gameFinished && <Text style={s.note}>Game finished</Text>}
    <Text style={s.label} accessibilityLiveRegion="polite">{status}</Text>
    {status !== 'Resolved' && <Text style={s.note}>Earliest estimated settlement   {time(expected)}</Text>}
    {expected != null && <Text style={s.note}>The estimate may change.</Text>}
    {resolution?.reporter && <Text style={s.note}>Reported by   {resolution.reporter}</Text>}
    {resolution?.wasDisputed && status === 'Resolved' && <Text style={s.note}>Previously disputed</Text>}
    {status === 'Resolved' && <>
      <Text style={s.note}>Resolved at   {time(resolvedAt)}</Text>
      {payouts ? <>
        <Text style={s.label}>{evidence.winner ? evidence.winner + ' won' : 'Split payout'}</Text>
        {payouts.map(row => <Text key={row.label} style={s.terms}>{row.label}   ${row.value} per share</Text>)}
        <Text style={s.note}>Check Profile for collection eligibility and credited amounts.</Text>
      </> : <Text style={s.note}>Verified payout unavailable.</Text>}
    </>}
  </View>;
}

// Render inside the existing ticket only while the disclosure is visible.
export function TicketRules({ rules }: { rules: ContractRules }) {
  const evidence = useRuleEvidence(rules, true);
  return <MarketRules evidence={evidence} />;
}

const s = StyleSheet.create({
  body: { gap: tokens.spacing.sm, paddingVertical: tokens.spacing.sm },
  label: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '700' },
  terms: { color: semantic.text.primary, fontSize: tokens.fontSize.md, lineHeight: tokens.lineHeight.body },
  note: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
  link: { color: semantic.text.accentDim, fontSize: tokens.fontSize.md, fontWeight: '600' },
  action: { minHeight: 44, justifyContent: 'center' },
});
