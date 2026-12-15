import { MarketCredit, MarketCreditGroup } from '@/components/MarketCredit';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { CalendarHistoryRelease, CalendarHistoryResponse } from '@myboon/shared/calendar';
import { reactionWindow } from '../calendar-reactions';
import { calendarDateLabel, releaseLocalDate, releaseSummary } from '../feed-calendar';
import { FEED_TOKENS } from '../feed-design';
import { storyHref } from '../feed-stories';

function endpoint(ms: number) {
  const date = new Date(ms);
  return date.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
    + ' ' + date.toISOString().slice(11, 16);
}

function Occurrence({ row, markets, now, open, onToggle }: {
  row: CalendarHistoryRelease;
  markets: CalendarHistoryResponse['markets'];
  now: number;
  open: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const day = calendarDateLabel(releaseLocalDate(row), { day: 'numeric', month: 'short', year: 'numeric' });
  const { figures, comparison } = releaseSummary(row);
  const window = reactionWindow(row, markets, now);
  const updateId = typeof row.updateId === 'string' && row.updateId.trim();
  return (
    <View style={s.occurrence}>
      <View style={s.line}>
        <Text accessibilityRole="header" style={s.date}>{day}</Text>
        {typeof row.period === 'string' && row.period.trim() ? <Text style={s.caption}>{row.period} report</Text> : null}
      </View>
      <View style={s.figures}>
        {figures.map(({ label, value }) => (
          <View accessible key={label} style={s.cell}>
            <Text style={s.caption}>{label}</Text>
            <Text style={[s.number, value === 'Unknown' && s.caption]}>{value}</Text>
          </View>
        ))}
      </View>
      {comparison ? <Text style={s.comparison}>{comparison}</Text> : null}
      {updateId ? (
        <Pressable accessibilityRole="link" accessibilityLabel={'Latest update for ' + day}
          style={s.link} onPress={() => router.push({ pathname: '/feed', params: { updateId } })}>
          <Text style={s.action}>Latest update  ›</Text>
        </Pressable>
      ) : null}
      {window ? (
        <View style={s.markets}>
          <Pressable accessibilityRole="button" accessibilityLabel={'24h market moves in USD for ' + day}
            accessibilityState={{ expanded: open }} style={[s.line, s.toggle]} onPress={onToggle}>
            <Text style={s.action}>24h market moves · USD</Text>
            <Text style={s.action}>{open ? '−' : '+'}</Text>
          </Pressable>
          {open && (
            <View style={s.moves}>
              <Text style={s.caption}>{endpoint(window.from)} – {endpoint(window.to)} UTC</Text>
              {window.moves.map((move, index) => (
                <View key={move.name + move.kind + index} style={s.line} accessible
                  accessibilityLabel={[move.name, move.kind, move.dir === 'none' ? 'unavailable'
                    : move.dir === 'flat' ? 'unchanged' : move.dir + ' ' + move.text.slice(1)].join(' ')}>
                  <Text style={s.instrument}>{move.name} <Text style={s.caption}>{move.kind}</Text></Text>
                  <Text style={[s.number, move.dir === 'up' && s.positive, move.dir === 'down' && s.negative]}>
                    {move.dir === 'none' ? 'Unavailable' : move.text}
                  </Text>
                </View>
              ))}
              <MarketCredit style={s.caption} sources={window.credits} />
            </View>
          )}
        </View>
      ) : <Text style={s.caption}>24h market moves unavailable</Text>}
    </View>
  );
}

export function ReleaseHistory({ history, now, expanded, onExpandedChange }: {
  history: CalendarHistoryResponse;
  now: number;
  expanded: Readonly<Record<string, boolean>>;
  onExpandedChange: (id: string, open: boolean) => void;
}) {
  const router = useRouter();
  const { entity, releases, markets } = history;
  const hasStory = releases.some(row => row.storySlug === entity.slug);
  return (
    <View style={s.history}>
      <View style={s.line}>
        <Text accessibilityRole="header" style={s.heading}>Previous releases</Text>
        {hasStory && (
          <Pressable accessibilityRole="link" style={s.link} onPress={() => router.push(storyHref(entity.slug))}>
            <Text style={s.action}>{typeof entity.name === 'string' && entity.name.trim() || 'Related'} story  ›</Text>
          </Pressable>
        )}
      </View>
      {!releases.length && <Text style={s.caption}>No earlier releases</Text>}
      <MarketCreditGroup style={s.caption}>
        {releases.map((row, index) => {
          const id = JSON.stringify([entity.slug, row.date, row.startsAt, row.title, row.period]);
          const open = expanded[id] ?? (index === 0);
          return (
            <Occurrence key={id} row={row} markets={markets} now={now}
              open={open} onToggle={() => onExpandedChange(id, !open)} />
          );
        })}
      </MarketCreditGroup>
    </View>
  );
}

const { colors, type, space, radius } = FEED_TOKENS;
const s = StyleSheet.create({
  history: { marginTop: space.lg, gap: space.sm },
  heading: { color: colors.text, fontSize: type.cardTitle, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  occurrence: {
    backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.card,
    paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.sm,
  },
  date: { color: colors.text, fontSize: type.body, fontWeight: '700' },
  caption: { color: colors.textDim, fontSize: type.caption, lineHeight: 17 },
  figures: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cell: { flexGrow: 1, flexBasis: '29%', minWidth: 80, gap: 2 },
  number: { color: colors.text, fontSize: type.body, fontWeight: '600', fontVariant: ['tabular-nums'] },
  comparison: { color: colors.text, fontSize: type.secondary },
  link: { minHeight: 44, justifyContent: 'center', maxWidth: '100%' },
  action: { color: colors.accent, fontSize: type.secondary, fontWeight: '600' },
  markets: { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth },
  toggle: { minHeight: 44, alignContent: 'center' },
  moves: { gap: space.xs },
  instrument: { color: colors.text, fontSize: type.secondary, lineHeight: 21 },
  positive: { color: colors.up },
  negative: { color: colors.down },
});
