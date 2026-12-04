import { useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { formatTokenAtomic, formatUsd } from '@/features/swap/swap.format';
import { buildPickerView } from '@/features/swap/swap.picker';
import { swapTheme as color } from '@/features/swap/swap.theme';
import type { SwapToken } from '@/features/swap/swap.types';

/** Fixed sheet height so the sheet does not jump as rows change. Rows scroll inside it. */
const PICKER_HEIGHT = 380;

export function SwapTokenPicker({
  query,
  onQuery,
  loading,
  error,
  held,
  remote,
  remoteFor,
  onSelect,
  onRetry,
}: {
  query: string;
  onQuery: (query: string) => void;
  /** A search is on its way: a small spinner in the search box, nothing else changes. */
  loading: boolean;
  error: boolean;
  /** What the wallet holds, biggest USD value first. */
  held: SwapToken[];
  /** Remote rows (Popular, or search results) and the query they answer. */
  remote: SwapToken[];
  remoteFor: string;
  onSelect: (token: SwapToken) => void;
  onRetry: () => void;
}) {
  const view = useMemo(
    () => buildPickerView({ query, held, remote, remoteFor }),
    [query, held, remote, remoteFor],
  );
  return (
    <View style={styles.content}>
      <View style={styles.searchBox}>
        <TextInput
          autoFocus
          value={query}
          onChangeText={onQuery}
          placeholder="Search token or paste mint"
          placeholderTextColor={color.dim}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.search}
          accessibilityLabel="Search tokens by name or mint"
        />
        {loading ? (
          <View style={styles.spinner} accessibilityLabel="Searching" accessibilityRole="progressbar">
            <ActivityIndicator size="small" color={color.gold} />
          </View>
        ) : null}
      </View>
      <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
        {error ? (
          <Pressable
            onPress={onRetry}
            style={styles.errorRow}
            accessibilityRole="button"
            accessibilityLabel="Retry token search"
          >
            <Text style={styles.error}>{"Couldn't load tokens."}</Text>
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        ) : null}
        {view.sections.map((section) => (
          <View key={section.title}>
            <Text style={styles.section} accessibilityRole="header">
              {section.title.toUpperCase()}
            </Text>
            {section.tokens.map((token) => (
              <TokenRow key={`${section.title}:${token.address}`} token={token} onSelect={onSelect} />
            ))}
          </View>
        ))}
        {view.none ? <Text style={styles.note}>No tokens found. Try a name or mint address.</Text> : null}
      </ScrollView>
    </View>
  );
}

function TokenRow({ token, onSelect }: { token: SwapToken; onSelect: (token: SwapToken) => void }) {
  const holding = token.balanceAtomic !== undefined;
  const usd = formatUsd(token.usdValue);
  return (
    <Pressable
      onPress={() => onSelect(token)}
      style={styles.token}
      accessibilityRole="button"
      accessibilityLabel={`${token.symbol}, ${token.name}, mint ${token.address}${token.verified === false ? ', unverified' : ''}`}
    >
      <SwapTokenAvatar token={token} />
      <View style={styles.identity}>
        <View style={styles.symbolRow}>
          <Text style={styles.symbol} numberOfLines={1}>{token.symbol}</Text>
          {token.verified === false ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>Unverified</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.note} numberOfLines={1}>{token.name}</Text>
      </View>
      {holding ? (
        <View style={styles.amounts}>
          <Text style={styles.balance}>{formatTokenAtomic(token.balanceAtomic, token.decimals)}</Text>
          {usd ? <Text style={styles.note}>{usd}</Text> : null}
        </View>
      ) : (
        <Text style={styles.mint}>
          {token.address.slice(0, 4)}…{token.address.slice(-4)}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { gap: 10, height: PICKER_HEIGHT },
  results: { flex: 1 },
  searchBox: { justifyContent: 'center' },
  search: {
    minHeight: 48,
    padding: 12,
    paddingRight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.card,
    color: color.text,
    fontSize: 14,
  },
  spinner: { position: 'absolute', right: 12, width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  section: {
    color: color.dim,
    fontFamily: 'monospace',
    fontSize: 10,
    letterSpacing: 0.6,
    paddingTop: 8,
    paddingBottom: 2,
  },
  note: { color: color.dim, fontSize: 12, lineHeight: 17 },
  errorRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 8,
    backgroundColor: color.card,
    paddingHorizontal: 12,
  },
  error: { color: color.dim, fontSize: 13 },
  retryText: { color: color.gold, fontSize: 14 },
  token: {
    minHeight: 60,
    gap: 10,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: color.border,
    paddingVertical: 8,
  },
  identity: { flex: 1, minWidth: 0 },
  symbolRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  symbol: { flexShrink: 1, color: color.text, fontSize: 15, fontWeight: '700' },
  badge: { borderWidth: 1, borderColor: color.gold, borderRadius: 4, paddingHorizontal: 4 },
  badgeText: { color: color.gold, fontSize: 9, lineHeight: 13 },
  amounts: { alignItems: 'flex-end' },
  balance: { color: color.text, fontSize: 13, fontFamily: 'monospace', fontVariant: ['tabular-nums'] },
  mint: { color: color.dim, fontSize: 11 },
});
