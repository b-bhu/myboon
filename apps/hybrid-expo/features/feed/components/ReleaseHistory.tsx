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

type HistoryProps = {
  history: CalendarHistoryResponse;
  now: number;
  expanded: Readonly<Record<string, boolean>>;
  onExpandedChange: (id: string, open: boolean) => void;
  agenda?: boolean;
};

// Equal prints can tell different stories. Only compare complete forecasts
// from this series, never substitute a prior print for the estimate.
function cpiComparison(rows: CalendarHistoryRelease[]) {
  const comparable = rows.filter(r => r.unit?.trim() === '%' && Number.isFinite(r.actual) && Number.isFinite(r.estimate));
  const match = comparable.find(r => r.actual === r.estimate);
  if (!match) return null;
  const surprise = comparable.find(r => r.date !== match.date && r.actual === match.actual && r.actual !== r.estimate);
  if (!surprise) return null;
  const month = (row: CalendarHistoryRelease) => calendarDateLabel(releaseLocalDate(row), { month: 'long' });
  if (month(surprise) === month(match)) return null;
  const direction = surprise.actual! > surprise.estimate! ? 'above' : 'below';
  return `At ${releaseSummary(match).figures[0].value}, ${month(surprise)} was ${direction} forecast and ${month(match)} matched it.`;
}

function AgendaHistory({ history, now, expanded, onExpandedChange }: HistoryProps) {
  const rows = history.releases.slice(0, 3);
  if (!rows.length) return null;
  const comparison = history.entity.slug === 'us-cpi' && cpiComparison(rows);
  const readings = rows.map(row => {
    const window = reactionWindow(row, history.markets, now);
    const spot = window?.moves.find(move => move.kind === 'spot');
    const [actual, forecast, previous] = releaseSummary(row).figures;
    const id = JSON.stringify([row.date, row.startsAt, row.title, row.period]);
    return { row, window, spot, actual, forecast, previous, id, open: expanded[id] ?? false };
  });
  // reactionWindow emits the verified Bitcoin spot source before any perpetual
  // sources. Expanded rows already credit every visible instrument below.
  const spotSources = readings.flatMap(r => r.spot && r.window && !r.open ? r.window.credits.slice(0, 1) : []);
  return <View style={s.history}>
    <Text accessibilityRole="header" style={s.heading}>Previous releases</Text>
    {!!comparison && <Text style={s.comparison}>{comparison}</Text>}
    <View style={s.cells}>
      <Text style={[s.caption, s.first]}>Release</Text>
      <Text style={[s.caption, s.column]}>Forecast</Text>
      <Text style={[s.caption, s.column]}>Actual</Text>
      <Text style={[s.caption, s.column]}>BTC 24h</Text>
      <View style={s.indicator} />
    </View>
    <MarketCreditGroup style={s.caption}>
      {readings.map(({ row, window, spot, actual, forecast, previous, id, open }) => {
        const date = releaseLocalDate(row);
        const day = calendarDateLabel(date, { day: 'numeric', month: 'short' });
        const stamp = row.startsAt && Number.isFinite(Date.parse(row.startsAt))
          ? new Date(row.startsAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'Time unconfirmed';
        const reported = Number.isFinite(row.actual) ? actual.value : '—';
        const details = [calendarDateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' }), stamp,
          previous.value === '—' ? null : 'Previous ' + previous.value];
        return <View key={id}>
          <Pressable testID={'release-' + row.date} accessibilityRole="button"
            accessibilityLabel={[day, 'Forecast ' + forecast.value, 'Actual ' + reported, 'BTC spot 24 hours ' + (spot?.text ?? 'unavailable')].join(', ')}
            accessibilityState={{ expanded: open }} onPress={() => onExpandedChange(id, !open)} style={[s.cells, s.toggle]}>
            <Text style={[s.number, s.first]}>{day}</Text>
            <Text testID={'forecast-' + row.date} style={[s.forecast, s.column]}>{forecast.value}</Text>
            <Text testID={'actual-' + row.date} style={[s.number, s.column]}>{reported}</Text>
            <Text testID={'spot-' + row.date} style={[s.number, s.column, spot?.dir === 'up' && s.positive, spot?.dir === 'down' && s.negative]}>
              {spot?.text ?? '—'}
            </Text>
            <Text style={[s.caption, s.indicator]}>{open ? '−' : '+'}</Text>
          </Pressable>
          {open && <View testID={'release-detail-' + row.date} style={s.context}>
            {!!row.title?.trim() && <Text style={s.number}>{row.title}</Text>}
            {!!row.period?.trim() && !row.title.includes(row.period) && <Text style={s.caption}>{row.period} report</Text>}
            <Text style={s.caption}>{details.filter(Boolean).join('    ')}</Text>
            {window && <>
              <Text style={s.caption}>{endpoint(window.from)} – {endpoint(window.to)} UTC</Text>
              {window.moves.filter(move => move.dir !== 'none').map(move => (
                <View key={move.name + move.kind} accessible style={s.line}>
                  <Text style={s.instrument}>{move.name} {move.kind}</Text>
                  <Text style={[s.number, move.dir === 'up' && s.positive, move.dir === 'down' && s.negative]}>{move.text}</Text>
                </View>
              ))}
              <MarketCredit style={s.caption} sources={window.credits} />
            </>}
          </View>}
        </View>;
      })}
      {readings.some(r => r.spot) && <Text style={s.caption}>BTC spot change over the 24-hour window around each release.</Text>}
      {!!spotSources.length && <MarketCredit style={s.caption} sources={spotSources} />}
    </MarketCreditGroup>
  </View>;
}

export function ReleaseHistory({ history, now, expanded, onExpandedChange, agenda }: HistoryProps) {
  const router = useRouter();
  if (agenda) return <AgendaHistory history={history} now={now} expanded={expanded} onExpandedChange={onExpandedChange} />;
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
  cells: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  first: { flex: 1.1 },
  column: { flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  indicator: { width: 14, textAlign: 'center' },
  forecast: { color: colors.textDim, fontSize: type.body },
  context: { backgroundColor: colors.screen, borderRadius: radius.sheet, padding: space.md, gap: space.sm },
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
