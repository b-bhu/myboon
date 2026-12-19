import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { MeteoraOperationState } from '../meteora.form';
import { openingStep } from '../meteora.create-progress';
import { METEORA_COLORS as c } from '../meteora.theme';

const actions = {
  create: ['Create position', 'Position created', 'Position prepared'],
  add: ['Add funds', 'Funds added', 'Deposit prepared'],
  claim: ['Claim fees', 'Fees claimed', 'Claim prepared'],
  remove: ['Remove liquidity', 'Liquidity removed', 'Withdrawal prepared'],
  close: ['Close position', 'Position closed', 'Withdrawal prepared'],
} as const;
const stages = ['Prepare transaction', 'Simulation', 'Wallet signature', 'Solana confirmation'];
const labels = ['Preparing transaction…', 'Simulating…', 'Waiting for wallet…', 'Confirming on Solana…'];

interface Props {
  action: keyof typeof actions;
  pair: string;
  summary: string;
  state: MeteoraOperationState;
  currentStep?: number;
  totalSteps?: number;
  completed: boolean;
  costs: ReactNode;
  onDismiss: () => void;
}

/** The same review stays visible until all transactions are confirmed.
 * A submitted signature, partial execution or a progress callback alone
 * cannot unlock the completion button. */
export function MeteoraTransactionProgress({
  action, pair, summary, state, completed, costs, onDismiss, currentStep, totalSteps,
}: Props) {
  const [heading, success, prepared] = actions[action];
  const step = completed ? stages.length : openingStep(state) ?? (state === 'preparing' ? 0 : 3);
  const checks = [prepared, 'Simulation passed', 'Wallet signed', 'Confirmed on Solana'];
  const label = completed ? success : state === 'syncing' || state === 'success' ? 'Checking position…' : labels[step];
  return <View style={s.panel} testID="meteora-transaction-progress">
    <View style={s.headingRow}>
      <Text style={s.heading}>{heading} · {pair}</Text>
      {completed && <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onDismiss}
        style={s.close} hitSlop={4}><MaterialIcons name="close" color={c.textDim} size={20} /></Pressable>}
    </View>
    <Text style={s.summary}>{summary}{totalSteps && totalSteps > 1 && currentStep
      ? ` · Transaction ${currentStep} of ${totalSteps}` : ''}</Text>
    <View style={s.steps}>
      {stages.map((name, i) => <View key={name} style={s.row}>
        <View style={s.icon}>
          {i === step ? <ActivityIndicator color={c.accent} size="small" /> :
            <MaterialIcons name={i < step ? 'check-circle' : 'radio-button-unchecked'}
              color={i < step ? c.positive : c.textFaint} size={20} />}
        </View>
        <Text style={[s.stage, step === i && s.active]}>{i < step ? checks[i] : name}</Text>
      </View>)}
    </View>
    {costs}
    <Pressable accessibilityLiveRegion="polite" accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !completed }} testID="meteora-transaction-outcome"
      disabled={!completed} onPress={completed ? onDismiss : undefined} style={[s.outcome, completed && s.done]}>
      {completed && <MaterialIcons name="check" color={c.positive} size={21} />}
      <Text style={[s.status, completed && s.active]}>{label}</Text>
    </Pressable>
  </View>;
}

const s = StyleSheet.create({
  panel: { paddingHorizontal: 5, paddingTop: 5 },
  headingRow: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 8 },
  heading: { flex: 1, fontSize: 18, fontWeight: '700', color: c.text },
  close: { width: 40, height: 40, borderRadius: 20, justifyContent: 'center', alignItems: 'center', backgroundColor: c.surface },
  summary: { fontSize: 14, color: c.textDim, marginTop: 2 },
  steps: { borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border, paddingVertical: 8, marginVertical: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  icon: { width: 22, alignItems: 'center' },
  stage: { flex: 1, fontSize: 14, color: c.textDim },
  active: { color: c.text, fontWeight: '600' },
  outcome: { minHeight: 54, marginTop: 12, flexDirection: 'row', gap: 8, alignItems: 'center',
    justifyContent: 'center', backgroundColor: c.surface, borderColor: c.border, borderWidth: 1, borderRadius: 8 },
  done: { backgroundColor: 'transparent', borderColor: c.positive },
  status: { fontSize: 15, fontWeight: '600', color: c.textDim, textAlign: 'center' },
});
