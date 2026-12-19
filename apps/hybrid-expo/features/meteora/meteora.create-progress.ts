import type { MeteoraExecutionUpdate, MeteoraOperationState } from './meteora.form';
import type { MeteoraExecutionProgress } from './meteora.pending';

/** Only report a creation after every signature in this intent has landed. */
export function confirmedPosition(progress: MeteoraExecutionProgress): MeteoraExecutionUpdate['confirmedPosition'] {
  const { pending, stage, totalSteps, signatures } = progress;
  if (stage !== 'confirmed_syncing' || pending?.action !== 'create_position'
    || pending.status !== 'confirmed_syncing' || !pending.resourceAddress
    || pending.intentId !== progress.intentId || totalSteps < 1 || progress.currentStep !== totalSteps
    || pending.totalSteps !== totalSteps || pending.steps.length !== totalSteps || signatures.length !== totalSteps
    || !pending.steps.every((step, index) => step.index === index && step.status === 'confirmed'
      && !!step.signature && step.signature === signatures[index])) return;
  return {
    address: pending.resourceAddress, signature: signatures[totalSteps - 1],
    wallet: pending.walletAddress, pool: pending.poolAddress,
  };
}

export const openingSteps = [
  'Preparing position', 'Simulating transaction', 'Wallet approval', 'Confirming on Solana',
] as const;

export function openingStep(state: MeteoraOperationState): number | null {
  switch (state) {
    case 'building': return 0;
    case 'simulating': return 1;
    case 'awaiting_wallet': return 2;
    case 'submitted':
    case 'confirming': return 3;
    default: return null;
  }
}
