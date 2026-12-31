import { useEffect, useLayoutEffect, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { StoryAssetLink } from '@myboon/shared/stories';
import type { StoryEvent, StorySummary } from '../feed.types';
import { FEED_TOKENS } from '../feed-design';
import { isCurrentStoryAsset, storyAssetKey, storyAssetSelection, storyInstrumentSymbol } from '../feed-market';
import { storyActionContext } from '../story-action';
import { TokenIcon } from '@/components/TokenIcon';
import { mintRef, perpRef, useTokenIdentities } from '@/lib/token-identity';
import { FeedSectionState } from './feed-section-state';

/** The reader remounts per account and Story. Latch the first selection
 * too, so expiry or displacement never silently selects its successor. */
export function useStoryAssets(story?: StorySummary | null, requestedMarket?: string, itemId?: string) {
  const [chosen, setChosen] = useState<string>();
  const [revision, tick] = useState(0);
  const now = Date.now();
  const selection = storyAssetSelection(story?.currentAssets ?? [], story?.markets ?? [], chosen, now, requestedMarket);
  const { current, selected, selectionKey } = selection;
  const refs = current.map(({ instrument }) => {
    if (instrument?.provider === 'hyperliquid') return perpRef(instrument.instrumentId);
    if (instrument?.network === 'solana' && instrument.contract) return mintRef(instrument.contract);
    return '';
  });
  const identities = useTokenIdentities(refs.filter(Boolean));
  useLayoutEffect(() => {
    if (chosen === undefined && selectionKey) setChosen(selectionKey);
  }, [chosen, selectionKey]);
  // Links expire while the reader is open, even without a new event or
  // successful network read. Check the clock again on returning to the app.
  const deadline = current.reduce((time, link) => link.role === 'secondary'
    ? Math.min(time, Date.parse(link.expiresAt)) : time, Infinity);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const refresh = () => tick(n => n + 1);
    const timer = setTimeout(refresh, Math.max(0, Math.min(deadline - Date.now(), 2_147_483_647)));
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [deadline, revision]);
  const choose = (key: string) => {
    if (current.some(link => storyAssetKey(link) === key && isCurrentStoryAsset(link, Date.now()))) setChosen(key);
  };
  const actionContext = storyActionContext(story?.entityId, itemId, selected, now);
  const hasChart = current.some(link => story?.markets.some(m => m.symbol === storyInstrumentSymbol(link)));
  return { ...selection, hasChart, choose, actionContext, icons: refs.map(ref => identities.get(ref)) };
}

function time(value: string) {
  const iso = new Date(value).toISOString();
  return iso.slice(0, 10) + ' ' + iso.slice(11, 19) + ' UTC';
}

function Association({ link, events, historical }: {
  link: StoryAssetLink; events: StoryEvent[]; historical?: boolean;
}) {
  const label = link.symbol === link.name ? link.name : link.name + ' (' + link.symbol + ')';
  if (link.role === 'primary') return <Text style={styles.body}>Primary asset {label}</Text>;
  const source = events.find(event => event.itemId === link.sourceItemId);
  const title = source?.report?.headline ?? source?.originalTitle ?? source?.text;
  return <View style={styles.association}>
    <Text style={styles.body}>Related asset {label}</Text>
    <Text style={styles.detail}>{link.reason}</Text>
    <Text selectable style={styles.caption}>Source update {title ?? link.sourceItemId}</Text>
    {source && Date.parse(source.eventAt) !== Date.parse(link.observedAt)
      ? <Text style={styles.caption}>Source time {time(source.eventAt)}</Text> : null}
    <Text style={styles.caption}>Observed {time(link.observedAt)}</Text>
    <Text style={styles.caption}>{historical ? 'Recorded expiry' : 'Expires'} {time(link.expiresAt)}</Text>
  </View>;
}

export function StoryAssetTabs({ selection }: { selection: ReturnType<typeof useStoryAssets> }) {
  const { options, selectionKey, choose, current, icons } = selection;
  if (!options.length) return <View style={styles.space} />;
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.space}
    contentContainerStyle={styles.assets} accessibilityRole="tablist">
    {options.map(({ label, key }, index) => {
      const active = key === selectionKey;
      const link = current[index]!;
      return <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: active }}
        accessibilityLabel={link.name + ' (' + label + ')'} onPress={() => choose(key)} style={styles.target}>
        <View style={[styles.ring, active && styles.selected]}>
          {icons[index]?.iconUrl ? <TokenIcon identity={icons[index]} size={29} letter={link.symbol} />
            : <Text style={styles.symbol} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>}
        </View>
      </Pressable>;
    })}
  </ScrollView>;
}

export function StoryAssetStatus({ selection, onRetry }: {
  selection: ReturnType<typeof useStoryAssets>; onRetry?: () => void;
}) {
  if (!selection.selected) return selection.options.length ? <FeedSectionState title="Selected asset is no longer available"
    text="Choose another asset below." /> : null;
  return !selection.market ? <FeedSectionState title="Price unavailable" onRetry={onRetry} /> : null;
}

export function StoryAssociation({ selection, events }: {
  selection: ReturnType<typeof useStoryAssets>; events: StoryEvent[];
}) {
  return selection.selected?.role === 'secondary' ? <Association link={selection.selected} events={events} /> : null;
}

/** Report-time evidence is never a tab or an input to the action resolver. */
export function ReportAssets({ links, events }: { links?: StoryAssetLink[]; events: StoryEvent[] }) {
  if (!links?.length) return null;
  return <View style={styles.history}>
    <Text accessibilityRole="header" style={styles.heading}>Assets at the time of this report</Text>
    {links.map(link => <Association key={link.assetId} link={link} events={events} historical />)}
  </View>;
}

const { colors, type } = FEED_TOKENS;
const styles = StyleSheet.create({
  space: { flex: 1 },
  assets: { alignItems: 'center' },
  target: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  ring: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  selected: { borderColor: colors.accent },
  symbol: { fontSize: 11, fontWeight: '700', color: colors.text, textAlign: 'center', paddingHorizontal: 2 },
  association: { gap: 4 },
  history: { gap: 8, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  heading: { color: colors.text, fontSize: type.body, lineHeight: 21, fontWeight: '700' },
  body: { color: colors.text, fontSize: type.secondary, lineHeight: 20, fontWeight: '600' },
  detail: { color: colors.textDim, fontSize: type.secondary, lineHeight: 20 },
  caption: { color: colors.textDim, fontSize: type.caption, lineHeight: 18 },
});
