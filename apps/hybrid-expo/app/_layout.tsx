import { ownCatalog, requestCatalog } from '@/lib/token-catalog-schedule';
import { AppState } from 'react-native';
import { usePathname } from 'expo-router';
import { NotificationListener } from '@/features/feed/components/feed-notifications';
import { AlertListener } from '@/features/polymarket/AlertListener';
import React from 'react';
import { Platform, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { PrivyProvider } from '@/providers/PrivyProvider';
import { WalletProvider } from '@/providers/WalletProvider';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { WalletSheetProvider } from '@/features/wallet/WalletSheetProvider';
import { PolymarketWalletProvider } from '@/hooks/usePolymarketWallet';
import { warmTokenIdentityCatalog } from '@/lib/token-identity';
import 'react-native-reanimated';

if (__DEV__ && Platform.OS !== 'web') {
  const { registerDevMenuItems } = require('expo-dev-client') as typeof import('expo-dev-client');
  void registerDevMenuItems([{
    name: 'Open offline market chart',
    callback: () => router.push('/dev-market-chart'),
    shouldCollapse: true,
  }]).catch(error => console.warn('Chart preview menu unavailable', error));
}

export default function RootLayout({ catalogEntry }: { catalogEntry?: 'stories' | 'other' } = {}) {
  const path = usePathname();
  React.useEffect(() => {
    let active = AppState.currentState === 'active';
    const catalog = ownCatalog(() => void warmTokenIdentityCatalog(), () => active);
    const listener = AppState.addEventListener('change', state => {
      active = state === 'active';
      catalog.flush();
    });
    return () => { listener.remove(); catalog.dispose(); };
  }, []);
  React.useEffect(() => {
    // Home and Feed resolve the reader's saved tab inside FeedSession.
    if (catalogEntry ? catalogEntry === 'other' : path !== '/' && path !== '/feed') requestCatalog();
  }, [catalogEntry, path]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <PrivyProvider>
          <WalletProvider>
            <PolymarketWalletProvider>
              <WalletSheetProvider>
                <View style={{ flex: 1 }}>
                  <ErrorBoundary>
                    <NotificationListener />
                    <AlertListener />
                    <Stack>
                        <Stack.Screen name="index" options={{ headerShown: false }} />
                        <Stack.Screen name="feed" options={{ headerShown: false }} />
                        <Stack.Screen name="stories" options={{ headerShown: false }} />
                        <Stack.Screen name="calendar" options={{ headerShown: false }} />
                        <Stack.Screen name="markets-now" options={{ headerShown: false }} />
                        <Stack.Screen name="wallets" options={{ headerShown: false }} />
                        <Stack.Screen name="market" options={{ headerShown: false }} />
                        <Stack.Screen name="story/[slug]" options={{ headerShown: false }} />
                        <Stack.Screen
                          name="swap"
                          options={{
                            headerShown: false,
                            presentation: 'transparentModal',
                            animation: 'slide_from_bottom',
                            contentStyle: { backgroundColor: 'transparent' },
                          }}
                        />
                        <Stack.Screen name="spot" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/polymarket" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/polymarket/market/[slug]" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/polymarket/updown" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/polymarket/sport/[sport]/[slug]" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/polymarket/position/[conditionId]" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/pacifica" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/pacifica/[symbol]" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/phoenix" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/phoenix/profile" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/phoenix/[symbol]" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/meteora" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/meteora/positions" options={{ headerShown: false }} />
                        <Stack.Screen name="markets/meteora/[poolAddress]" options={{ headerShown: false }} />
                    </Stack>
                  </ErrorBoundary>
                </View>
                <StatusBar style="light" />
              </WalletSheetProvider>
            </PolymarketWalletProvider>
          </WalletProvider>
        </PrivyProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
