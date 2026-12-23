import { useLocalSearchParams } from 'expo-router';
import { PhoenixMarketDetailScreen } from '@/features/perps/PhoenixMarketDetailScreen';

export default function PhoenixMarketSymbolRoute() {
  const { symbol, marketId } = useLocalSearchParams<{
    symbol?: string | string[];
    marketId?: string | string[];
  }>();
  const route = typeof symbol === 'string' && !Array.isArray(marketId) ? symbol.toUpperCase() : '';
  return (
    <PhoenixMarketDetailScreen
      key={JSON.stringify([route, marketId])}
      symbol={route}
      marketId={typeof marketId === 'string' ? marketId : undefined}
    />
  );
}
