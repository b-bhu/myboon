import { useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import type { groupStoryDays } from '../use-story-days';
import { FEED_TOKENS } from '../feed-design';

export const chartHeight = 232;
export const approach = 96;
const compressionRatio = .1;

export function pinnedHeight(reduced: boolean) {
  return chartHeight * (reduced ? 1 : 1 - compressionRatio);
}

// The natural chart slot never changes. Move the entire day stack by the
// amount the pinned plot has given back. On reversal these same offsets
// unwind, without issuing a scrollTo or replacing the chart.
export function readerMotion(y: Animated.Value, chartTop: number, reduced: boolean) {
  const samples = Array.from({ length: 25 }, (_, i) => i / 24);
  const inputRange = samples.map(t => chartTop - approach * (1 - t));
  const compression = samples.map(t => reduced ? 0 : compressionRatio * t * t * (3 - 2 * t));
  return {
    stick: y.interpolate({ inputRange: [chartTop, chartTop + 1], outputRange: [0, 1], extrapolateLeft: 'clamp' }),
    scale: y.interpolate({ inputRange, outputRange: compression.map(x => 1 - x), extrapolate: 'clamp' }),
    lift: y.interpolate({ inputRange, outputRange: compression.map(x => -chartHeight * x), extrapolate: 'clamp' }),
  };
}

function Paragraph({ text }: { text: string }) {
  // Emphasize one existing quantity. Never rewrite, normalize or insert prose.
  const quantity = /(?:\$\d[\d,]*(?:\.\d+)?(?: (?:million|billion|trillion)\b|[KMB]\b)?|\b\d+(?:\.\d+)?%)/.exec(text);
  return <Text selectable style={s.paragraph}>{quantity ? <>
    {text.slice(0, quantity.index)}<Text style={s.bold}>{quantity[0]}</Text>{text.slice(quantity.index + quantity[0].length)}
  </> : text}</Text>;
}

export function StoryDay({ item, y, start }: {
  item: ReturnType<typeof groupStoryDays>['days'][number]; y: Animated.Value; start: number;
}) {
  const [box, measure] = useState({ y: 0, height: 0 });
  const [heading, setHeading] = useState(0);
  // A day owns the outgoing gap. The next day pushes its heading off by
  // limiting translation to exactly the remaining height of this section.
  const top = start + box.y;
  const travel = Math.max(0, box.height - heading);
  const translateY = travel ? y.interpolate({
    inputRange: [top, top + travel], outputRange: [0, travel], extrapolate: 'clamp',
  }) : 0;
  return <View style={s.day} onLayout={e => measure(e.nativeEvent.layout)}>
    <Animated.View style={[s.heading, { transform: [{ translateY }] }]}
      onLayout={e => setHeading(e.nativeEvent.layout.height)}>
      <Text accessibilityRole="header" style={s.name}>{item.label}</Text>
      <Text style={s.date}>{item.date}</Text>
    </Animated.View>
    {item.rows.map(row => <Paragraph key={row.id} text={row.text} />)}
  </View>;
}

const c = FEED_TOKENS.colors;
const s = StyleSheet.create({
  day: { paddingBottom: 2 },
  heading: { zIndex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'baseline',
    backgroundColor: c.ground, paddingVertical: 12 },
  name: { color: c.text, fontSize: 22, lineHeight: 25, fontWeight: '800', letterSpacing: -.8 },
  date: { color: c.textDim, fontSize: 14, fontWeight: '500' },
  paragraph: { color: c.text, fontSize: 16, lineHeight: 24, letterSpacing: -.1, marginBottom: 18 },
  bold: { fontWeight: '700' },
});
