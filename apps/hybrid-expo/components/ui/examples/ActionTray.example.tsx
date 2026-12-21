import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ActionTray } from '../ActionTray';
export default function ActionTrayExample() {
  const [open, setOpen] = useState(true);
  return (
    <View style={{ flex: 1, backgroundColor: '#031F2C', padding: 20 }}>
      <Text style={{ color: 'white' }}>Wallet demo surface</Text>
      <Pressable onPress={() => setOpen(true)}>
        <Text style={{ color: '#FFD166' }}>Open tray</Text>
      </Pressable>
      <ActionTray
        visible={open}
        title="Choose token"
        onDismiss={() => setOpen(false)}
        footer={<Text style={{ color: 'white' }}>Balances are example data</Text>}
      >
        <View style={{ padding: 20, gap: 16 }}>
          {['SOL · 2.4', '$USDC · 128.00', 'BONK · 1,240,000'].map((x) => (
            <Text key={x} style={{ color: 'white', padding: 14 }}>
              {x}
            </Text>
          ))}
        </View>
      </ActionTray>
    </View>
  );
}
