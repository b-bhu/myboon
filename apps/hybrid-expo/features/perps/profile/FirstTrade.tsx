import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { s, usePalette } from './ui';

const candles =
  '<svg viewBox="0 0 114 96" fill="none" stroke-width="2" stroke-linecap="round">' +
  '<circle cx="57" cy="48" r="43" fill="#063343" stroke="#185a70" stroke-width="1"/><path d="M4 32h106M4 64h106" stroke="#296477" stroke-width="1" stroke-dasharray="2 6"/>' +
  '<g stroke="#06d6a0"><path d="M37 44v29M77 20v39"/><rect x="32" y="50" width="10" height="15" rx="2" fill="#075967"/><rect x="72" y="27" width="10" height="23" rx="2" fill="#075967"/></g>' +
  '<g stroke="#ffd166"><path d="M57 31v34"/><rect x="52" y="38" width="10" height="19" rx="2" fill="#52483a"/><path d="M21 13v8m-4-4h8M96 70v6m-3-3h6"/></g></svg>';

export function FirstTrade({
  orders,
  hasOrders,
  explore,
}: {
  orders: boolean;
  hasOrders: boolean;
  explore: () => void;
}) {
  const c = usePalette();
  const { height } = useWindowDimensions();
  return (
    <View style={{ alignItems: 'center', paddingTop: Math.max(12, Math.min(100, height * 0.24 - 120)) }}>
      <SvgXml xml={candles} width={114} height={96} />
      <Text
        accessibilityRole="header"
        style={[s.bold, { marginTop: 16, fontSize: 20, color: c.text, textAlign: 'center' }]}
      >
        {orders ? 'No open orders' : 'No open positions'}
      </Text>
      <Text
        style={{
          color: c.muted,
          textAlign: 'center',
          fontSize: 14,
          lineHeight: 21,
          marginTop: 8,
          maxWidth: 255,
        }}
      >
        {orders
          ? 'Limit orders will appear here until they fill or you cancel them.'
          : hasOrders
            ? 'Your position will appear here when an order fills.'
            : 'Pick a market to start trading.'}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={explore}
        style={{
          width: '100%',
          maxWidth: 280,
          minHeight: 49,
          marginTop: 24,
          borderRadius: 13,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: c.gold,
        }}
      >
        <Text style={[s.bold, { color: c.gold, fontSize: 15 }]}>Explore markets</Text>
      </Pressable>
    </View>
  );
}
