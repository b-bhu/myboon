import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable } from 'react-native';
import { semantic, tokens } from '@/theme';

export function MeteoraBack({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={onPress} disabled={disabled}
    style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: tokens.colors.lift, alignItems: 'center', justifyContent: 'center' }}>
    <MaterialIcons name="arrow-back" size={20} color={semantic.text.primary} />
  </Pressable>;
}
