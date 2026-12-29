import { DetailSession } from '@/features/polymarket/DetailSession';
import { useLocalSearchParams } from 'expo-router';
import { PolymarketInspectionScreen } from '@/features/polymarket/PolymarketInspectionScreen';
import { parsePositionLink } from '@/features/polymarket/position/positionLink';
import { PositionDetailScreen } from '@/features/polymarket/position/PositionDetailScreen';

export default function PolymarketPositionDetailRoute() {
  const params = useLocalSearchParams();
  const target = parsePositionLink(params);
  if (target === 'inspection') return <PolymarketInspectionScreen params={params} />;

  return (
    <DetailSession>
      <PositionDetailScreen target={target} />
    </DetailSession>
  );
}
