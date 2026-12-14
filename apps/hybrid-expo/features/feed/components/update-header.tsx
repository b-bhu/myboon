import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FEED_TOKENS } from '../feed-design';
import { updateTimeAgo } from '../feed-updates';

const colors = FEED_TOKENS.colors;
export function Bookmark({ saved, toggle }: { saved: boolean; toggle: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={saved ? 'Remove bookmark' : 'Save update'}
    accessibilityState={{ selected: saved }} onPress={toggle} style={({ pressed }) => [styles.bookmark, pressed && styles.pressed]}>
    <MaterialIcons name={saved ? 'bookmark' : 'bookmark-border'} size={21} color={saved ? colors.accent : colors.textDim} />
  </Pressable>;
}

export function Identity({ post, now }: { post: TimelineUpdate; now: Date }) {
  return <View style={styles.identity}>
    {post.imageUrl ? <Image source={post.imageUrl} style={styles.avatar} cachePolicy="memory" />
      : <View style={styles.avatar}><Text style={styles.name}>{post.entityName[0]}</Text></View>}
    <Text style={styles.name} numberOfLines={1}>{post.entityName}</Text>
    <Text style={styles.small}>{updateTimeAgo(post.publishedAt, now)}</Text>
  </View>;
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 36, marginBottom: 4 },
  avatar: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.lift },
  bookmark: { position: 'absolute', right: 0, top: 4, width: 46, height: 44, alignItems: 'center', justifyContent: 'center' },
  name: { color: colors.text, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  small: { color: colors.textDim, fontSize: 12 },
  pressed: { backgroundColor: colors.lift },
});
