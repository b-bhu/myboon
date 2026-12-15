import { MarketCreditGroup } from '@/components/MarketCredit';
import { useState } from 'react';
import { Pressable, View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { TokenChecks, styles } from '@/features/token-detail/TokenChecks';
import { tokenRoute } from '@/features/token-detail/state';

export function SwapChecks({ mint, symbol, onClose }: { mint: string; symbol: string; onClose: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const router = useRouter();
  const route = tokenRoute(mint);
  return <View>
    <View style={styles.line}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}>
        <Text style={styles.link}>{symbol} checks {expanded ? '−' : '+'}</Text>
      </Pressable>
      {route && <Pressable accessibilityRole="button" onPress={() => { onClose(); router.push(route); }}>
        <Text style={styles.link}>Token details ›</Text>
      </Pressable>}
    </View>
    {expanded && <MarketCreditGroup style={styles.note}>
      <TokenChecks part="overview" mint={mint} />
      <TokenChecks part="safety" mint={mint} />
    </MarketCreditGroup>}
  </View>;
}
