import { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { PHOENIX_MARK_SVG } from '../../home/marketBrandAssets';
import { FEED_TOKENS, monoFontFamily } from '../feed-design';
import { latestStamp } from '../latest-time';
import { useLatestLinks } from '../use-latest-links';
import { LatestMarket } from './LatestMarket';
import { LatestTicks } from './LatestTicks';
import { Identity } from './update-header';

type Props = {
  items: TimelineUpdate[]; initialId: string; active: boolean; onClose: () => void; endMs: number;
};

export function LatestReader(props: Props) {
  return <Reader key={props.initialId} {...props} />;
}

function Reader({ items, initialId, active, onClose, endMs }: Props) {
  const [id, setId] = useState(initialId);
  const index = items.findIndex(p => p.id === id);
  const post = items[index]!;
  const { top, bottom, left, right } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const { story, actions, open, loading, failed, retry, notice, busy } = useLatestLinks(post, active);
  const [lead, ...body] = post.body.split(/\n\s*\n/);
  const single = actions.length === 1;
  const compact = width / fontScale < 365;
  const pad = Math.max(14, Math.min(22, width * .045));
  function select(i: number) {
    const next = items[i];
    if (!next || next.id === id) return;
    offset.current = 0;
    scroll.current?.scrollTo({ animated: false, y: 0 });
    setId(next.id);
  }
  // Android destroys a hidden native Modal, including its ScrollView.
  function restore() {
    if (offset.current > 0) scroll.current?.scrollTo({ animated: false, y: offset.current });
  }
  return <Modal visible={active} presentationStyle="fullScreen" animationType="none" onRequestClose={onClose}
    statusBarTranslucent navigationBarTranslucent onShow={restore}>
    <View style={[s.root, { paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right }]}
      accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <View style={[s.top, { paddingRight: pad }]} accessibilityState={{ busy: loading }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onClose} style={s.back}>
          <MaterialIcons name="arrow-back" size={23} color={c.text} />
        </Pressable>
        <Identity post={post} />
        {story && <Pressable accessibilityRole="link" accessibilityLabel={'Story · ' + post.entityName}
          disabled={busy} accessibilityState={{ busy }} onPress={() => open(story)} style={s.link}>
          <Text style={s.gold}>Story</Text><MaterialIcons name="chevron-right" size={18} color={c.accent} />
        </Pressable>}
      </View>
      <ScrollView ref={scroll} style={s.scroll} contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 24 }}
        scrollEventThrottle={16} onScroll={e => { if (active) offset.current = Math.max(0, e.nativeEvent.contentOffset.y); }}
        onContentSizeChange={restore}>
        <View style={s.headlineArea}>
          <View style={s.scroll} accessibilityLiveRegion="polite">
            <Text style={s.date}>{latestStamp(Date.parse(post.publishedAt))}</Text>
            <Text accessibilityRole="header" style={[s.title, { fontSize: Math.min(28, Math.max(23, width * .063)) }]}>
              {post.headline}
            </Text>
          </View>
          {items.length > 1 && <LatestTicks items={items} index={index} height={130} onSelect={select} />}
        </View>
        <Text style={s.lead}>{lead}</Text>
        <LatestMarket items={items} index={index} endMs={endMs} active={active} detail />
        {body.map((paragraph, i) => <Text style={s.body} key={i}>{paragraph}</Text>)}
        {notice && <Text style={s.status} accessibilityLiveRegion="polite">{notice}</Text>}
        {failed.map(group => <Pressable key={group} accessibilityRole="button" disabled={busy} style={s.link} onPress={() => retry(group)}>
          <Text style={s.gold}>{'Retry ' + (group === 'story' ? 'Story' : group === 'phoenix' ? 'Phoenix' : 'Spot and Wallet Swap')}</Text>
        </Pressable>)}
      </ScrollView>
      {!!actions.length && <View style={s.strip}>
        {actions.map((action, i) => <Pressable key={action.identity} accessibilityRole="button" disabled={busy} accessibilityState={{ busy }}
          accessibilityLabel={action.name + ' · ' + action.caption} onPress={() => open(action)}
          style={[s.action, single && { paddingHorizontal: pad - 6 }, i > 0 && s.separator]}>
          {(single || !compact) && (action.app === 'phoenix'
            ? <SvgXml xml={PHOENIX_MARK_SVG} width={21} height={22} />
            : <MaterialIcons name={action.app === 'spot' ? 'show-chart' : 'swap-horiz'} size={21} color={c.accent} />)}
          <View style={single ? s.single : s.stack}>
            <Text style={[s.name, single && s.gold]}>{action.name}</Text>
            <Text style={s.caption}>{action.caption}</Text>
          </View>
          {single && <MaterialIcons name="north-east" size={19} color={c.accent} />}
        </Pressable>)}
      </View>}
    </View>
  </Modal>;
}

const c = FEED_TOKENS.colors;
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.screen },
  scroll: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: '#185162' },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  link: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingLeft: 6 },
  gold: { fontSize: 14, fontWeight: '600', color: c.accent, flexShrink: 1 },
  headlineArea: { flexDirection: 'row', gap: 8, paddingTop: 16 },
  date: { fontSize: 12, fontFamily: monoFontFamily(), color: '#a4c4d1', textTransform: 'uppercase', marginTop: 4 },
  title: { fontWeight: '700', letterSpacing: -.63, marginTop: 9, color: c.text },
  lead: { fontSize: 17, lineHeight: 25, color: '#edf5f7', marginTop: 15, marginBottom: 18 },
  body: { fontSize: 16, lineHeight: 25, color: '#d5e6eb', marginTop: 18 },
  status: { fontSize: 13, color: c.textDim, marginTop: 12 },
  strip: { flexDirection: 'row', paddingHorizontal: 6, backgroundColor: '#042735', borderTopWidth: 1, borderColor: '#185162' },
  action: { flex: 1, flexDirection: 'row', minHeight: 48, padding: 4, gap: 5, alignItems: 'center', justifyContent: 'center' },
  separator: { borderLeftWidth: 1, borderColor: '#185162' },
  single: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 9 },
  stack: { flexShrink: 1 },
  name: { color: c.accent, fontWeight: '600', fontSize: 13 },
  caption: { fontSize: 12, color: '#a4c4d1' },
});
