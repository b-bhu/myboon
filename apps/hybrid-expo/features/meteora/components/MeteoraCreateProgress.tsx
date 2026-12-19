import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { openingSteps } from '../meteora.create-progress';
import { METEORA_COLORS as c } from '../meteora.theme';

const completed = ['Position prepared', 'Simulation passed', 'Wallet signed'];

export function MeteoraCreateProgress({ step, amounts, pair }: {
  step: number; amounts: string[]; pair: string;
}) {
  return <View style={s.container} testID="meteora-create-progress">
    <Text style={s.heading}>Opening {pair} position</Text>
    <Text style={s.amount}>{amounts.join(' + ')}</Text>
    <View accessibilityLiveRegion="polite" accessible
      accessibilityLabel={`Step ${step + 1} of ${openingSteps.length}. ${openingSteps[step]}`}>
      {openingSteps.map((label, i) => <View key={label} style={s.row}>
        <View style={s.icon}>
          {step === i ? <ActivityIndicator size="small" color={c.accent} /> :
            <MaterialIcons name={i < step ? 'check-circle' : 'radio-button-unchecked'}
              size={20} color={i < step ? c.positive : c.textFaint} />}
        </View>
        <Text style={[s.label, i === step && s.active]}>{i < step ? completed[i] : label}</Text>
      </View>)}
    </View>
  </View>;
}

const s = StyleSheet.create({
  container: { paddingHorizontal: 6, paddingTop: 8, paddingBottom: 16 },
  heading: { fontSize: 18, fontWeight: '700', color: c.text },
  amount: { marginTop: 6, paddingBottom: 16, borderBottomWidth: 1, borderColor: c.border,
    fontSize: 14, color: c.textDim, marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 12 },
  icon: { width: 24, alignItems: 'center' },
  label: { fontSize: 15, color: c.textDim, flex: 1 },
  active: { color: c.text, fontWeight: '700' },
});
