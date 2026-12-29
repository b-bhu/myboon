import { DetailSession } from '@/features/polymarket/DetailSession';
import { PolymarketInspectionScreen } from '@/features/polymarket/PolymarketInspectionScreen';
import { hasInspectionParams } from '@/features/polymarket/polymarket.navigation';
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { PolymarketSportDetailScreen } from '@/features/polymarket/PolymarketSportDetailScreen';
import { semantic, tokens } from '@/theme';

const SAFE_SPORT_CODE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export default function PolymarketSportDetailRoute() {
  const params = useLocalSearchParams<{ sport?: string; slug?: string }>();
  const sport = typeof params.sport === 'string' ? params.sport.toLowerCase() : '';
  if (hasInspectionParams(params)) return <PolymarketInspectionScreen params={params} />;
  const slug = typeof params.slug === 'string' ? params.slug : '';

  if (!slug || !SAFE_SPORT_CODE.test(sport)) {
    return (
      <View style={styles.screen}>
        <Text style={styles.text}>Invalid sport market route</Text>
      </View>
    );
  }

  return <DetailSession><PolymarketSportDetailScreen sport={sport} slug={slug} /></DetailSession>;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: semantic.background.screen,
    padding: tokens.spacing.lg,
  },
  text: {
    color: semantic.text.primary,
    fontSize: tokens.fontSize.md,
  },
});
