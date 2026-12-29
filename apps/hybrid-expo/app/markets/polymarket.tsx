import { useLocalSearchParams } from 'expo-router';
import PolymarketDiscoverScreen from '@/features/polymarket/PolymarketDiscoverScreen';
import { isPolymarketPreviewEnabled } from '@/features/polymarket/navigationSession';
import { PolymarketInspectionScreen } from '@/features/polymarket/PolymarketInspectionScreen';
import { hasInspectionParams } from '@/features/polymarket/polymarket.navigation';

export default function PolymarketRoute() {
  const params = useLocalSearchParams();
  if (hasInspectionParams(params)) return <PolymarketInspectionScreen params={params} />;
  return <PolymarketDiscoverScreen preview={isPolymarketPreviewEnabled()} />;
}
