import { PanResponder, Pressable, Text, View } from 'react-native';
import { useMemo } from 'react';
import { METEORA_COLORS as c } from '../meteora/meteora.theme';

export function SheetHeading({
  title,
  close,
  closeLabel,
  titleRef,
}: {
  title: string;
  close: () => void;
  closeLabel?: string;
  titleRef?: React.Ref<Text>;
}) {
  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) => g.dy > 6 && g.dy > Math.abs(g.dx),
        onPanResponderRelease: (_, g) => {
          if (g.dy >= 50) close();
        },
      }),
    [close],
  );
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}
    >
      <Text
        ref={titleRef}
        accessibilityRole="header"
        style={[
          closeLabel ? { maxWidth: '41%', flexShrink: 1 } : null,
          { fontSize: 18, fontWeight: '700', color: c.text },
        ]}
      >
        {title}
      </Text>
      <View
        {...drag.panHandlers}
        style={{
          position: 'absolute',
          left: '30%',
          right: '30%',
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 48, height: 5, borderRadius: 4, backgroundColor: '#7099A6' }} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={closeLabel ?? 'Close ' + title.toLowerCase()}
        onPress={close}
        style={{ minHeight: 44, minWidth: 60, alignItems: 'flex-end', justifyContent: 'center' }}
      >
        <Text style={{ color: c.accent, fontWeight: '700', fontSize: 14 }}>Close</Text>
      </Pressable>
    </View>
  );
}
