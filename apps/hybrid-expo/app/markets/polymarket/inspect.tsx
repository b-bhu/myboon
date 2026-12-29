import { Stack, useLocalSearchParams } from 'expo-router';
import { PolymarketInspectionScreen } from '@/features/polymarket/PolymarketInspectionScreen';

export default function InspectRoute() {
  const params = useLocalSearchParams();
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <PolymarketInspectionScreen params={params} />
    </>
  );
}
