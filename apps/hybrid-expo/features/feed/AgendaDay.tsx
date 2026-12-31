import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  agendaFigures, releaseGroups, shortDate, startTime, timeLabel, weekday, type Release,
} from './calendar-agenda';
import type { CalendarEvent } from './calendar.types';
import { FEED_TOKENS } from './feed-design';
import { eventLocalDate } from './feed-calendar';

type Open = (event: CalendarEvent) => void;

function Clock({ minutes }: { minutes: number }) {
  const angle = 6 * (minutes % 60);
  return <View style={s.clock} accessible={false} importantForAccessibility="no-hide-descendants">
    {Array.from({ length: 12 }, (_, i) =>
      <View key={i} style={[s.dial, { transform: [{ rotate: (i * 30) + 'deg' }] }]}>
        <View style={[s.tick, i * 5 < minutes && s.lit]} />
      </View>)}
    <View style={[s.dial, { transform: [{ rotate: angle + 'deg' }] }]}><View style={s.hand} /></View>
    <View style={s.pivot} />
  </View>;
}

function ReleaseGroup({ rows, now, next, open }: { rows: Release[]; now: number; next: boolean; open: Open }) {
  const lead = rows[0]!;
  const timed = Number.isFinite(startTime(lead));
  const minutes = Math.ceil((startTime(lead) - now) / 60_000);
  const claims = lead.country === 'US' && rows.length > 1 && rows.every(event => /jobless claims/i.test(event.title));
  const title = claims ? 'US jobless claims' : [lead.country, 'releases'].filter(Boolean).join(' ');
  const figures = rows.map(agendaFigures);
  const labels = figures[0]!.map(figure => figure.label);
  const shared = figures.every(list => list.length === labels.length && list.every((f, i) => f.label === labels[i]));
  return <View testID="release-group" style={next ? s.feature : s.group}>
    {next && <View style={s.row}>
      <View style={s.flex}>
        <Text style={s.time}>{timeLabel(lead)}    In {minutes} min</Text>
        <Text style={s.headline}>{lead.country ? title : 'Next release'}</Text>
      </View>
      <Clock minutes={minutes} />
    </View>}
    {(!next && timed || shared && !!labels.length) && <View style={s.columns}>
      <Text style={[s.flex, s.time]}>{next || !timed ? '' : [timeLabel(lead), lead.country].filter(Boolean).join('  ')}</Text>
      {shared && labels.map(label => <Text key={label} style={[s.meta, s.cell, s.right]}>{label}</Text>)}
      <View style={s.arrow} />
    </View>}
    {rows.map((event, index) => {
      const values = figures[index]!;
      const description = [event.title, event.country, timeLabel(event), ...values.map(f => f.label + ' ' + f.value)].filter(Boolean);
      return <Pressable key={event.id} testID={'event-' + event.id} accessibilityRole="button"
        accessibilityLabel={description.join(', ')} onPress={() => open(event)} style={s.row}>
        <View style={s.flex}>
          <Text style={s.name}>{event.title}</Text>
          {!timed && <Text style={s.meta}>{[event.country, timeLabel(event)].filter(Boolean).join('  ')}</Text>}
        </View>
        {values.map(f => <View key={f.label} style={s.cell}>
          {!shared && <Text style={[s.meta, s.right]}>{f.label}</Text>}
          <Text style={[s.figure, s.right]}>{f.value}</Text>
        </View>)}
        <Text style={s.arrow}>›</Text>
      </Pressable>;
    })}
  </View>;
}

function Earnings({ event, open }: { event: Extract<CalendarEvent, { type: 'earnings' }>; open: Open }) {
  return <Pressable testID={'event-' + event.id} accessibilityRole="button" onPress={() => open(event)} style={s.row}>
    <View style={s.flex}>
      <Text style={s.name}>{event.symbol}</Text>
      <Text style={s.meta}>{timeLabel(event)}</Text>
    </View>
    {agendaFigures(event).map(f => <View key={f.label} style={s.metric}>
      <Text style={[s.meta, s.right]}>{f.label}</Text><Text style={[s.figure, s.right]}>{f.value}</Text>
    </View>)}
    <Text style={s.arrow}>›</Text>
  </Pressable>;
}

type Props = {
  day: string;
  today: string;
  selected: boolean;
  now: number;
  rows: CalendarEvent[];
  confirmed: boolean;
  nextDay?: Release[];
  expanded: string[];
  toggle: (key: string) => void;
  open: Open;
  jump: (day: string) => void;
  measure: (y: number) => void;
};

export function AgendaDay({ day, today, selected, now, rows, confirmed, nextDay, expanded, toggle, open, jump, measure }: Props) {
  const reports = rows.filter(event => event.type === 'earnings');
  const groups = releaseGroups(rows);
  const current = day === today;
  const isPast = (group: Release[]) => current && startTime(group[0]!) <= now;
  const earlier = groups.filter(isPast);
  const ahead = groups.filter(group => !isPast(group));
  const feature = current && ahead.find(group => startTime(group[0]!) > now && group.some(event => event.actual == null));
  const next = nextDay?.[0];
  function disclosure(key: string, label: string) {
    const visible = expanded.includes(key);
    return <Pressable testID={key} accessibilityRole="button" accessibilityState={{ expanded: visible }}
      style={s.row} onPress={() => toggle(key)}>
      <Text style={[s.name, s.flex, visible && s.mint]}>{label}</Text><Text style={s.arrow}>{visible ? '−' : '+'}</Text>
    </Pressable>;
  }
  return <View testID={'section-' + day} style={s.section} onLayout={e => measure(e.nativeEvent.layout.y)}>
    <View style={s.date}>
      <Text accessibilityRole="header" style={[s.heading, selected && !current && s.mint]}>{current ? 'Today' : weekday(day)}</Text>
      <Text style={s.dateLabel}>{shortDate(day)}</Text>
      {current && <Text style={[s.meta, s.flex, s.right]}>Local time</Text>}
    </View>
    {!rows.length && <Text style={s.meta}>{confirmed ? 'No events scheduled' : 'Schedule incomplete'}</Text>}
    {ahead.map(group => <View key={group[0]!.id} testID={group === feature ? 'next-release' : undefined}>
      <ReleaseGroup rows={group} next={group === feature} now={now} open={open} />
    </View>)}
    {reports.length > 2 && disclosure('earnings-' + day, reports.length + ' earnings reports')}
    {(reports.length <= 2 || expanded.includes('earnings-' + day)) &&
      reports.map(event => <Earnings key={event.id} event={event} open={open} />)}
    {!!earlier.length && disclosure('earlier-' + day, 'Earlier today')}
    {expanded.includes('earlier-' + day) && earlier.map(group =>
      <ReleaseGroup key={group[0]!.id} rows={group} now={now} next={false} open={open} />)}
    {next && <Pressable testID="next-macro-day" onPress={() => jump(eventLocalDate(next))}
      accessibilityRole="button" style={s.jump}>
      <View style={s.columns}>
        <Text style={[s.meta, s.flex]}>Next macro day</Text>
        <Text style={s.time}>{weekday(eventLocalDate(next))} {shortDate(eventLocalDate(next))} at {timeLabel(next)}</Text>
        <Text style={s.arrow}>›</Text>
      </View>
      <Text style={s.name}>{nextDay!.map(event => event.title).join(' and ')}</Text>
    </Pressable>}
  </View>;
}

const colors = FEED_TOKENS.colors;
const s = StyleSheet.create({
  section: { paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  date: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 8 },
  dateLabel: { color: colors.textDim, fontSize: 17 },
  heading: { color: colors.text, fontSize: 23, letterSpacing: -0.6, fontWeight: '800' },
  group: { marginTop: 6 },
  feature: { marginHorizontal: -8, marginBottom: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.lift },
  headline: { color: colors.text, fontWeight: '800', letterSpacing: -0.6, fontSize: 24, marginTop: 3 },
  time: { color: colors.up, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  meta: { color: colors.textDim, fontSize: 13 },
  mint: { color: colors.up },
  name: { color: colors.text, fontSize: 15, fontWeight: '600' },
  figure: { color: colors.text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 46, paddingVertical: 7 },
  columns: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 },
  cell: { width: '21%' },
  metric: { maxWidth: '30%' },
  right: { textAlign: 'right' },
  flex: { flex: 1 },
  arrow: { width: 14, color: colors.textDim, fontSize: 22, textAlign: 'right' },
  jump: { minHeight: 46, gap: 3, paddingVertical: 5 },
  clock: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', borderRadius: 28, borderWidth: 3, borderColor: colors.up },
  dial: { position: 'absolute', height: 44, alignItems: 'center' },
  tick: { width: 2, height: 4, backgroundColor: colors.textFaint },
  lit: { backgroundColor: colors.up },
  hand: { width: 2, height: 16, marginTop: 6, backgroundColor: colors.text },
  pivot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.up },
});
