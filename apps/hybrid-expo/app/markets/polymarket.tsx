import { useLocalSearchParams } from 'expo-router';
import PolymarketDiscoverScreen from '@/features/polymarket/PolymarketDiscoverScreen';
import { isPolymarketPreviewEnabled } from '@/features/polymarket/navigationSession';
import { PolymarketInspectionScreen } from '@/features/polymarket/PolymarketInspectionScreen';
import { hasInspectionParams } from '@/features/polymarket/polymarket.navigation';

export default function PolymarketRoute() {
  const params = useLocalSearchParams();
  if (hasInspectionParams(params)) return <PolymarketInspectionScreen params={params} />;
  const preview = isPolymarketPreviewEnabled();
  const { competition, date, tab } = params;
  return <PolymarketDiscoverScreen preview={preview} entry={preview && competition !== undefined ? {
    league: typeof competition === 'string' && competition.trim() ? competition.trim() : 'invalid-competition-link',
    date: typeof date === 'string' ? date : null,
    tab: typeof tab === 'string' ? tab : null,
  } : undefined} />;
}
