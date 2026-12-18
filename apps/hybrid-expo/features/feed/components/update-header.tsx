import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TokenIcon } from '@/components/TokenIcon';
import { FEED_TOKENS } from '../feed-design';
import { updateTimeAgo } from '../feed-updates';

const colors = FEED_TOKENS.colors;
export function Bookmark({ saved, toggle }: { saved: boolean; toggle: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={saved ? 'Remove bookmark' : 'Save update'}
    accessibilityState={{ selected: saved }} onPress={toggle} style={({ pressed }) => [styles.bookmark, pressed && styles.pressed]}>
    <MaterialIcons name={saved ? 'bookmark' : 'bookmark-border'} size={21} color={saved ? colors.accent : colors.textDim} />
  </Pressable>;
}

// Reviewed Atlas asset slug → verified token seed ID. Attachments can refer
// to a different subject, and even text-only updates have an entity.
const assetIcons = new Map([
  ['bitcoin', 'btc'],
  ['cardano', 'ada'],
  ['crude-oil-wti', 'cl'],
  ['ethereum', 'eth'],
  ['gold', 'gold'],
  ['hyperliquid', 'hype'],
  ['internet-computer', 'icp'],
  ['shiba-inu', 'shib'],
  ['solana', 'sol'],
  ['stellar', 'xlm'],
  ['tron', 'trx'],
  ['venice-token', 'vvv'],
  ['xrp', 'xrp'],
]);

export function Identity({ post, now }: { post: TimelineUpdate; now?: Date }) {
  const iconId = assetIcons.get(post.entitySlug);
  return <View style={[styles.identity, !now && styles.compact]}>
    {post.entityType === 'asset'
      ? <TokenIcon identity={iconId ? { iconUrl: '/tokens/icon/' + iconId } : null} letter={post.entityName} size={28} />
      : post.imageUrl ? <Image source={post.imageUrl} style={styles.avatar} cachePolicy="memory" />
      : <View style={styles.avatar}><Text style={styles.name}>{post.entityName[0]}</Text></View>}
    <Text style={[styles.name, !now && styles.heading]} numberOfLines={now ? 1 : undefined}>{post.entityName}</Text>
    {now ? <Text style={styles.small}>{updateTimeAgo(post.publishedAt, now)}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 36, marginBottom: 4 },
  compact: { minHeight: 40, paddingRight: 0, marginBottom: 0, flexGrow: 1, flexShrink: 1 },
  heading: { fontSize: 16, letterSpacing: -0.25 },
  avatar: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.lift },
  bookmark: { position: 'absolute', right: 0, top: 4, width: 46, height: 44, alignItems: 'center', justifyContent: 'center' },
  name: { color: colors.text, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  small: { color: colors.textDim, fontSize: 12 },
  pressed: { backgroundColor: colors.lift },
});
