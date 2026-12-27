import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import { formatWalletAtomicAmount } from '../meteora.wallet-balances';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { SwipeToConfirm } from '@/features/markets/action/SwipeToConfirm';
import { NO_DATA } from '@/lib/format';
import type { MeteoraPhaseTwoPreview } from '../meteora.form';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';

export interface MeteoraDepositFooterProps {
  pool: MeteoraPoolDetail | null;
  /** The exact preview snapshot the parent intends to execute. */
  preview: MeteoraPhaseTwoPreview | null;
  amountX: string;
  amountY: string;
  /** False exactly when the shown preview is the one that will run. */
  confirmDisabled: boolean;
  comesBack?: string | null;
  consentKey?: string;
  pendingLabel?: string;
  fallbackPrice?: string | null;
  notice?: string | null;
  retry?: { label: string; run: () => void } | null;
  onConfirm: () => void;
}

function NeutralStrip({ title, message }: { title: string; message: string }) {
  return (
    <View style={styles.strip}>
      <Text style={styles.stripTitle} selectable>{title}</Text>
      <Text style={styles.stripMessage} selectable>{message}</Text>
    </View>
  );
}

export function MeteoraDepositCosts({ preview, comesBack }: Pick<MeteoraDepositFooterProps, 'preview' | 'comesBack'>) {
  const estimate = preview?.reviewedCosts;
  const setup = estimate && BigInt(estimate.binArrayRentLamports) + BigInt(estimate.bitmapExtensionRentLamports);
  const network = estimate?.maximumNetworkFeeLamports;
  const accountRent = estimate?.tokenAccountRentLamports;
  return (
    <View style={styles.summary}>
      <View style={styles.summaryLine}>
        <View>
          <Text style={styles.summaryText}>Max network fee</Text>
          <Text style={styles.summaryValue}>{network != null ? `${formatWalletAtomicAmount(network, 9)} SOL` : NO_DATA}</Text>
        </View>
        <View style={styles.rentColumn}>
          <Text style={styles.summaryText}>Est. rent back at close</Text>
          <Text style={styles.summaryValue}>{comesBack != null ? `${comesBack} SOL` : NO_DATA}</Text>
        </View>
      </View>
      {accountRent != null && BigInt(accountRent) > 0n && (
        <Text style={styles.summaryText}>Token account rent · up to {formatWalletAtomicAmount(accountRent, 9)} SOL, separate from closing</Text>
      )}
      {setup !== undefined && setup > 0n && (
        <Text style={styles.summaryText}>Nonrefundable setup · {formatWalletAtomicAmount(setup.toString(), 9)} SOL</Text>
      )}
      {preview && preview.transactionCount > 1 && (
        <Text style={styles.summaryText}>{preview.transactionCount} transactions to approve</Text>
      )}
    </View>
  );
}

/** One pinned summary and swipe from draft through approval. */
export function MeteoraDepositFooter({
  pool, preview, amountX, amountY, confirmDisabled, comesBack,
  consentKey, pendingLabel, fallbackPrice, notice, retry, onConfirm,
}: MeteoraDepositFooterProps) {
  const warnings = preview?.warnings ?? [];
  const estimate = preview?.reviewedCosts;
  const complete = estimate?.complete && estimate.maximumNetworkFeeLamports != null &&
    estimate.tokenAccountRentLamports != null && comesBack != null;
  const swipeDisabled = confirmDisabled || !pool || !preview || !complete || warnings.some(warning => warning.blocking);
  const price = Number(preview?.currentPrice ?? fallbackPrice);
  const total = Number(amountX || '0') * price + Number(amountY || '0');
  const usd = pool?.tokenY.address === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const value = pool && Number.isFinite(total) && total > 0 && price > 0
    ? usd ? total < 0.01 ? '<$0.01' : '$' + total.toFixed(2)
      : `≈ ${total.toLocaleString('en-US', { maximumSignificantDigits: 5 })} ${pool.tokenY.symbol}`
    : undefined;

  return (
    <View style={styles.footer} testID="meteora-deposit-footer">
      {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
      {retry ? (
        <Pressable accessibilityRole="button" onPress={retry.run} style={styles.retry}>
          <Text style={styles.link}>{retry.label}</Text>
        </Pressable>
      ) : null}
      <View testID="meteora-inline-deposit">
        {warnings.length ? (
          <View style={styles.strips}>
            {warnings.map((warning) => (
              <NeutralStrip
                key={`${warning.code}-${warning.message}`}
                title={warning.blocking ? 'Action required' : 'Check before signing'}
                message={warning.message}
              />
            ))}
          </View>
        ) : null}
        <MeteoraDepositCosts preview={preview} comesBack={comesBack} />
        <SwipeToConfirm
          label={pendingLabel ?? 'Swipe to open'}
          consentKey={consentKey}
          value={value}
          accent="accent"
          disabled={swipeDisabled}
          onComplete={onConfirm}
          testID="meteora-review-swipe"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { flexShrink: 0, borderTopColor: METEORA_COLORS.border, borderTopWidth: StyleSheet.hairlineWidth },
  notice: { color: METEORA_COLORS.textDim, fontSize: 13, paddingTop: 6 },
  link: { color: METEORA_COLORS.accent, fontSize: 13, fontWeight: '600' },
  retry: { minHeight: 36, justifyContent: 'center' },
  strips: { gap: 8 },
  strip: {
    gap: 1,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  stripTitle: {
    color: METEORA_COLORS.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
  },
  stripMessage: {
    color: METEORA_COLORS.textDim,
    fontSize: 13,
    lineHeight: 18,
  },
  summary: { gap: 4, paddingVertical: 8 },
  summaryLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', columnGap: 8 },
  summaryText: { color: METEORA_COLORS.textDim, fontSize: 12, lineHeight: 17 },
  summaryValue: { color: METEORA_COLORS.text, fontWeight: '600', fontSize: 13, fontVariant: ['tabular-nums'] },
  rentColumn: { alignItems: 'flex-end' },
});
