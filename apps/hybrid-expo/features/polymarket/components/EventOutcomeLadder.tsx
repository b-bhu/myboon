import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { semantic, tokens } from '@/theme';
import { BinaryQuestion } from '../BinaryQuestion';
import type { GroupedDetail, GroupedLine } from '../catalog/details';
import { useSelectionHistory } from '../catalog/selectionHistory';
import { MultiLineChart } from './MultiLineChart';

/**
 * EventOutcomeLadder + ResolutionRulesSheet — multi-outcome event detail
 * (Polymarket redesign PRD §5). Odds display in three formats; execution prices
 * stay in contract cents.
 */

export type EventOddsFormat = 'probability' | 'decimal' | 'american';

const colors = [tokens.colors.accent, tokens.colors.viridian, tokens.colors.vermillion];
const pageSize = 4;

function Compare({ lines, anchor, attempt, retry }: {
  lines: GroupedLine[]; anchor: string; attempt: number; retry: () => void;
}) {
  const { width } = useWindowDimensions();
  const [choosing, setChoosing] = useState(false);
  const [selection, setSelection] = useState(() => [anchor, ...lines.map(line => line.key).filter(key => key !== anchor)]
    .slice(0, colors.length));
  const verified = lines.filter(line => selection.includes(line.key));
  const ids = verified.map(line => line.detail.outcomes[0].target!.assetId);
  const history = useSelectionHistory(ids, '1h', {}, attempt);
  const series = verified.map((line, index) => ({
    label: lines.filter(other => other.label === line.label).length > 1 ? line.detail.question : line.label,
    color: colors[index], points: history.lines[index] ?? [],
  }));
  const plotted = series.filter(line => line.points.length > 1);
  return (
    <View style={styles.comparison}>
      <Text accessibilityRole="header" style={styles.rowLabel}>Yes probabilities over 7 days</Text>
      {lines.length > colors.length && <>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: choosing }} style={styles.control}
          onPress={() => setChoosing(!choosing)}>
          <Text style={styles.link}>{choosing ? 'Done' : 'Choose up to three'}</Text>
        </Pressable>
        {choosing && lines.map(line => {
          const checked = selection.includes(line.key);
          const disabled = !checked && verified.length === colors.length;
          return (
            <Pressable key={line.key} accessibilityRole="checkbox" accessibilityState={{ checked, disabled }}
              disabled={disabled} style={[styles.control, checked && styles.selectedGroup]}
              onPress={() => setSelection(verified.filter(item => item.key !== line.key).map(item => item.key)
                .concat(checked ? [] : [line.key]))}>
              <Text style={checked ? styles.link : styles.note}>{line.detail.question}</Text>
            </Pressable>
          );
        })}
      </>}
      {history.loading ? <ActivityIndicator accessibilityLabel="Loading comparison" color={tokens.colors.accent} /> : (
        <>
          {plotted.length > 1 && <MultiLineChart series={plotted} width={width - 2 * tokens.spacing.lg} height={172} />}
          {series.map((line, index) => (
            <Text key={ids[index]} style={{ color: line.color }}>
              {line.label}{line.points.length < 2 ? '  (history unavailable)' : ''}
            </Text>
          ))}
          {verified.length < 2 ? <Text style={styles.note}>Choose at least two questions.</Text> :
            (history.failed || plotted.length < 2) && (
            <Pressable accessibilityRole="button" onPress={retry} style={styles.control}>
              <Text style={styles.link}>{history.failed ? 'History failed. Retry' : 'Too little history to compare. Refresh'}</Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

/** Only the current page mounts streams. Selection follows SDK identity, even
 * when the event is read again after following a story or opening Wallet. */
export function GroupedOutcomeLadder({ detail, read, retry, attempt }: {
  detail: GroupedDetail;
  read: 'loading' | 'failed' | 'ready';
  retry: () => void;
  attempt: number;
}) {
  const [view, setView] = useState({ group: detail.eventId, anchor: detail.selected, compare: false });
  const group = detail.groups.find(item => item.id === view.group);
  const index = group?.lines.findIndex(line => line.key === view.anchor) ?? -1;
  if (!group || index < 0) {
    return <View style={styles.comparison}>
      <Text style={styles.heading}>{detail.title}</Text>
      <Text style={styles.note}>This question is unavailable.</Text>
      <Pressable accessibilityRole="button" onPress={retry} style={styles.control}>
        <Text style={styles.link}>Retry</Text>
      </Pressable>
    </View>;
  }
  const start = Math.floor(index / pageSize) * pageSize;
  const lines = group.lines.slice(start, start + pageSize);
  const comparable = group.lines.filter(line => !!line.detail.outcomes[0].target);
  const comparing = view.compare && comparable.length > 1;
  const changePage = (delta: number) => {
    const next = group.lines[start + delta * pageSize];
    if (next) setView({ group: group.id, anchor: next.key, compare: true });
  };
  return (
    <View style={styles.comparison}>
      <Text accessibilityRole="header" style={styles.heading}>{detail.title}</Text>
      {detail.groups.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist" contentContainerStyle={styles.tabs}>
        {detail.groups.map(item => (
          <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: item.id === group.id }}
            onPress={() => setView({ group: item.id, anchor: item.lines[0].key, compare: true })}
            style={[styles.control, item.id === group.id && styles.selectedGroup]}>
            <Text style={styles.groupName}>{item.title === detail.title ? 'Overview' : item.title}</Text>
          </Pressable>
        ))}
      </ScrollView>}
      <Text style={styles.note}>{group.exclusive ? 'Only one outcome can win.' : 'Each question settles separately.'}</Text>
      {read === 'failed' ? <Pressable accessibilityRole="button" style={styles.control} onPress={retry}>
        <Text style={styles.link}>Refresh failed. Retry</Text>
      </Pressable> : read === 'loading' ? <Text style={styles.note}>Refreshing questions…</Text> : null}
      {comparing ? <Compare key={group.id} lines={comparable} anchor={view.anchor} attempt={attempt} retry={retry} /> :
        comparable.length > 1 && (
          <Pressable style={styles.control} accessibilityRole="button" onPress={() => setView({ ...view, compare: true })}>
            <Text style={styles.link}>Compare outcomes</Text>
          </Pressable>
        )}
      <View accessibilityRole="list">
        {lines.map(line => (
          <BinaryQuestion key={line.key} detail={line.detail} read={read} retry={retry} attempt={attempt}
            row={{ label: line.label, selected: !comparing && line.key === view.anchor,
              onInspect: () => setView({ group: group.id, anchor: line.key, compare: !comparing && line.key === view.anchor }) }}
          />
        ))}
      </View>
      {group.lines.length > pageSize && <View style={styles.pager}>
        <Pressable accessibilityRole="button" disabled={!start} style={styles.control} onPress={() => changePage(-1)}>
          <Text style={start ? styles.link : styles.note}>Previous</Text>
        </Pressable>
        <Text accessibilityLiveRegion="polite" style={styles.note}>{start + 1}–{start + lines.length} of {group.lines.length}</Text>
        <Pressable accessibilityRole="button" disabled={start + lines.length >= group.lines.length}
          style={styles.control} onPress={() => changePage(1)}>
          <Text style={start + lines.length < group.lines.length ? styles.link : styles.note}>Next</Text>
        </Pressable>
      </View>}
    </View>
  );
}

export interface EventOutcomeRow {
  id: string;
  label: string;
  /** Probability 0–1. */
  price: number;
}

export function formatEventOdds(price: number, format: EventOddsFormat): string {
  if (!Number.isFinite(price) || price <= 0 || price >= 1) return '--';
  if (format === 'probability') return `${Math.round(price * 100)}%`;
  if (format === 'decimal') return (1 / price).toFixed(2);
  return price > 0.5
    ? `-${Math.round((price / (1 - price)) * 100)}`
    : `+${Math.round(((1 - price) / price) * 100)}`;
}

export function EventOutcomeLadder({
  outcomes,
  selectedId,
  onSelect,
  oddsFormat,
}: {
  outcomes: EventOutcomeRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  oddsFormat: EventOddsFormat;
}) {
  return (
    <View accessibilityRole="list">
      {outcomes.map((outcome) => {
        const selected = outcome.id === selectedId;
        return (
          <Pressable
            key={outcome.id}
            accessibilityRole="button"
            accessibilityLabel={`${outcome.label} at ${formatEventOdds(outcome.price, oddsFormat)}`}
            accessibilityState={{ selected }}
            style={[styles.row, selected && styles.rowSelected]}
            onPress={() => onSelect(outcome.id)}>
            <Text style={[styles.rowLabel, selected && styles.rowLabelSelected]} numberOfLines={1}>
              {outcome.label}
            </Text>
            <View style={styles.rowRight}>
              <Text style={[styles.rowOdds, selected && styles.rowLabelSelected]}>
                {formatEventOdds(outcome.price, oddsFormat)}
              </Text>
              <Text style={styles.rowCents}>{Math.round(outcome.price * 100)}¢</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ResolutionRulesSheet({
  visible,
  description,
  onClose,
}: {
  visible: boolean;
  description: string | null;
  onClose: () => void;
}) {
  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close resolution details"
          style={styles.backdropTouch}
          onPress={onClose}
        />
        <View style={styles.sheet}>
          <View style={styles.grabber} />
          <Text style={styles.title}>How this resolves</Text>
          <Text style={styles.body}>
            {description ?? 'Resolution details will appear here when available.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Got it"
            style={styles.closeBtn}
            onPress={onClose}>
            <Text style={styles.closeText}>Got it</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  comparison: { gap: tokens.spacing.sm },
  heading: { color: semantic.text.primary, fontWeight: '700', fontSize: tokens.fontSize.lg },
  tabs: { gap: tokens.spacing.sm, alignItems: 'center' },
  selectedGroup: { backgroundColor: semantic.background.lift, borderRadius: tokens.radius.md },
  groupName: { color: semantic.text.primary, fontWeight: '600', fontSize: tokens.fontSize.md },
  note: { color: semantic.text.dim, fontSize: tokens.fontSize.md },
  control: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: tokens.spacing.sm },
  link: { color: tokens.colors.accent, fontWeight: '600', fontSize: tokens.fontSize.md },
  pager: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: semantic.border.muted,
    backgroundColor: tokens.colors.surface,
    marginBottom: 6,
  },
  rowSelected: {
    backgroundColor: tokens.colors.lift,
    borderColor: tokens.colors.primary,
  },
  rowLabel: {
    flex: 1,
    fontFamily: 'monospace',
    fontSize: 12,
    color: semantic.text.primary,
    marginRight: 8,
  },
  rowLabelSelected: {
    color: semantic.text.accent,
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: 1,
  },
  rowOdds: {
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '700',
    color: semantic.text.primary,
  },
  rowCents: {
    fontFamily: 'monospace',
    fontSize: 9,
    color: semantic.text.faint,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,31,44,.72)',
    justifyContent: 'flex-end',
  },
  backdropTouch: {
    ...StyleSheet.absoluteFillObject,
  },
  sheet: {
    backgroundColor: tokens.colors.ground,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
    gap: 8,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 999,
    backgroundColor: semantic.text.faint,
    opacity: 0.6,
    marginBottom: 2,
  },
  title: {
    fontFamily: 'monospace',
    fontSize: 15,
    fontWeight: '800',
    color: semantic.text.primary,
  },
  body: {
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    color: semantic.text.dim,
  },
  closeBtn: {
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.colors.primary,
    marginTop: 4,
  },
  closeText: {
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '800',
    color: tokens.colors.bone,
  },
});
