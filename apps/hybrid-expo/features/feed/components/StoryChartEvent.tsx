import type { StoryMarker } from '@myboon/shared/stories';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { reportTime, selectedMarker } from '../story-markers';
import { FEED_TOKENS } from '../feed-design';

const { colors, type } = FEED_TOKENS;
type Props = {
  groups: { at: number; items: StoryMarker[] }[];
  selected: StoryMarker | null;
  select: (marker: StoryMarker | null) => void;
  openPost: (id: string) => void;
  formatDate: (ms: number) => string;
  width: number;
  partial?: boolean;
};

function Steps({ label, index, count, step }: {
  label: 'Group' | 'Update'; index: number; count: number; step: (delta: number) => void;
}) {
  if (count < 2) return null;
  const arrow = (delta: number) => {
    const disabled = index + delta < 0 || index + delta >= count;
    return <Pressable style={styles.icon} accessibilityRole="button" disabled={disabled}
      accessibilityState={{ disabled }} accessibilityLabel={`${delta < 0 ? 'Previous' : 'Next'} ${label.toLowerCase()}`}
      onPress={() => step(delta)}>
      <Text style={[styles.glyph, { color: disabled ? colors.textFaint : colors.accent }]}>{delta < 0 ? '‹' : '›'}</Text>
    </Pressable>;
  };
  return <View style={[styles.row, styles.steps]}>
    {arrow(-1)}
    <Text style={styles.count} accessibilityLabel={`${label} ${index + 1} of ${count}`}>{label} {index + 1}/{count}</Text>
    {arrow(1)}
  </View>;
}

export function ReportChartEvent({ choices, selected, observed, missing, choose, dismiss }: {
  choices: StoryMarker[];
  selected: StoryMarker | null;
  observed?: { observedAt: number; price: string };
  missing: boolean;
  choose: (item: StoryMarker) => void;
  dismiss: () => void;
}) {
  if (choices.length) return <View style={styles.line}>
    <View style={styles.row}>
      <Text accessibilityRole="header" style={styles.meta}>{choices.length} updates</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Close update choices" style={styles.icon} onPress={dismiss}>
        <Text style={styles.glyph}>×</Text>
      </Pressable>
    </View>
    {choices.map((item, index) => <Pressable key={item.id} accessibilityRole="button"
      accessibilityState={{ selected: selected?.id === item.id }} style={styles.choice} onPress={() => choose(item)}>
      <Text style={styles.meta}>{index + 1}. {reportTime(Date.parse(item.occurredAt))}</Text>
      <Text style={styles.body}>{item.text}</Text>
    </Pressable>)}
  </View>;
  if (!selected) return null;
  return <View style={styles.choice} accessibilityLiveRegion="polite">
    <Text style={styles.meta}>Update at {reportTime(Date.parse(selected.occurredAt))}</Text>
    {missing ? <Text style={styles.meta}>{observed ? 'No candle covers this update.' : 'Update outside this range.'}</Text> : null}
    {observed ? <Text style={styles.body}>First later close {observed.price} at {reportTime(observed.observedAt)}</Text> : null}
  </View>;
}

export function StoryChartEvent({ groups, selected, select, openPost, formatDate, width, partial }: Props) {
  const newest = groups.at(-1)?.items.at(-1);
  if (!selected) {
    if (!newest) return null;
    const count = groups.reduce((sum, group) => sum + group.items.length, 0);
    const label = partial ? `${count} shown · Loading older updates…` : `${count} ${count === 1 ? 'update' : 'updates'} on chart`;
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Show the newest update" onPress={() => select(newest)}
      style={[styles.row, styles.line]}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.glyph}>›</Text>
    </Pressable>;
  }

  const close = <Pressable accessibilityRole="button" accessibilityLabel="Close chart update"
    onPress={() => select(null)} style={styles.icon}>
    <Text style={styles.glyph}>×</Text>
  </Pressable>;
  const { group: groupIndex, event: item } = selectedMarker(groups, selected);
  const items = groups[groupIndex]?.items ?? [];
  const index = item ? items.indexOf(item) : -1;
  if (!item) return <View style={[styles.row, styles.line]}>
    <Text style={styles.meta}>This entry is outside the available market coverage.</Text>
    {close}
  </View>;

  const stepUpdate = (delta: number) => {
    const next = items[index + delta];
    if (next) select(next);
  };
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => items.length > 1 && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy),
    onPanResponderRelease: (_, { dx, dy }) => {
      if (Math.abs(dx) > Math.max(32, Math.abs(dy))) stepUpdate(dx < 0 ? 1 : -1);
    },
  });
  return <View style={styles.line}>
    <View {...swipe.panHandlers}>
      <View style={styles.row}>
        <Text style={styles.meta}>{formatDate(Date.parse(item.occurredAt))}</Text>
        {close}
      </View>
      <Text style={styles.body} accessibilityLiveRegion="polite">{item.text}</Text>
    </View>
    {item.updateId ? <Pressable accessibilityRole="link" style={styles.link} onPress={() => openPost(item.updateId!)}>
      <Text style={styles.action}>Open original update</Text>
    </Pressable> : null}
    {partial ? <Text style={styles.meta}>Loading older updates…</Text> : null}
    <View style={width >= 352 ? styles.controls : undefined}>
      <Steps label="Group" index={groupIndex} count={groups.length} step={delta => {
        const next = groups[groupIndex + delta]?.items.at(-1);
        if (next) select(next);
      }} />
      <Steps label="Update" index={index} count={items.length} step={stepUpdate} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  choice: { minHeight: 44, justifyContent: 'center', gap: 4, paddingVertical: 8 },
  line: { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth },
  row: { minHeight: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  controls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  steps: { flexGrow: 1 },
  icon: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  glyph: { fontSize: type.section, color: colors.textDim },
  meta: { flex: 1, color: colors.textDim, fontSize: type.caption, lineHeight: 18 },
  count: { flexShrink: 1, color: colors.textDim, fontSize: type.caption, textAlign: 'center' },
  body: { fontSize: type.body, color: colors.text, lineHeight: 21 },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  action: { color: colors.accent, fontSize: type.secondary, fontWeight: '600' },
});
