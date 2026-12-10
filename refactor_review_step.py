import os
import re

step_code = """import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { MeteoraPoolDetail, MeteoraStrategy } from '@myboon/shared/meteora';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatMeteoraRangePrice } from '@/features/meteora/meteora.form';
import type { MeteoraPhaseTwoPreview, MeteoraPreviewCost } from '@/features/meteora/meteora.form';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import { SwipeToConfirm } from '@/features/markets/action/SwipeToConfirm';
import { getMeteoraPreviewCta } from '@/features/meteora/meteora.preview-cta';
import { meteoraRefundableNativeSum } from '@/features/meteora/components/MeteoraCostBanner';
import type { MeteoraOperationState } from '@/features/meteora/meteora.form';

export interface MeteoraPositionReviewStepProps {
  pool: MeteoraPoolDetail | null;
  preview: MeteoraPhaseTwoPreview | null;
  strategy: MeteoraStrategy;
  amountX: string;
  amountY: string;
  addMode: boolean;
  confirmDisabled: boolean;
  blockerMessage?: string | null;
  costs?: MeteoraPreviewCost[];
  onClose: () => void;
  onConfirm: () => void;
  operationState: MeteoraOperationState;
}

const STRATEGY_LABELS: Record<MeteoraStrategy, string> = {
  spot: 'Spot',
  curve: 'Curve',
  bid_ask: 'Bid Ask',
};

function displayedPrice(value: string | undefined): string {
  if (!value) return '—';
  return formatMeteoraRangePrice(value, false);
}

function displayedRange(minPrice: string | undefined, maxPrice: string | undefined): string {
  if (!minPrice || !maxPrice) return '—';
  return `${displayedPrice(minPrice)} – ${displayedPrice(maxPrice)}`;
}

function DetailRow({ label, value, subValue }: { label: string; value: string; subValue?: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <View style={styles.detailValueContainer}>
        <Text style={styles.detailValue} selectable>{value}</Text>
        {subValue ? <Text style={styles.detailSubValue}>{subValue}</Text> : null}
      </View>
    </View>
  );
}

export function MeteoraPositionReviewStep({
  pool,
  preview,
  strategy,
  amountX,
  amountY,
  addMode,
  confirmDisabled,
  blockerMessage,
  costs,
  onClose,
  onConfirm,
  operationState,
}: MeteoraPositionReviewStepProps) {
  const tokenX = pool?.tokenX.symbol ?? 'Token X';
  const tokenY = pool?.tokenY.symbol ?? 'Token Y';
  
  const executableRange = displayedRange(
    preview?.executableMinPrice,
    preview?.executableMaxPrice,
  );

  const putInParts = [];
  if (amountX && Number(amountX) > 0) putInParts.push(`${amountX} ${tokenX}`);
  if (amountY && Number(amountY) > 0) putInParts.push(`${amountY} ${tokenY}`);
  const putIn = putInParts.join(' + ') || '—';

  const shape = addMode ? 'Spot' : `${STRATEGY_LABELS[strategy]} · ${preview?.binCount ?? '?'} bins`;

  const effectiveCosts = costs ?? preview?.costs ?? [];
  const nativeReserveCost = effectiveCosts.find(c => c.label === 'Total native required');
  const otherCosts = effectiveCosts.filter(c => c.label !== 'Total native required');
  const nativeReserve = nativeReserveCost?.value ?? '0 SOL';
  const refundableSum = meteoraRefundableNativeSum(effectiveCosts, 'SOL');

  const isConfirmDisabled = confirmDisabled || !preview;
  
  const cta = getMeteoraPreviewCta({
    loading: false,
    poolAvailable: true,
    activeTab: 'position',
    positionFundingMode: 'wallet',
    locallyValid: true,
    insufficientBalance: false,
    preview: preview ? { canExecute: true } : null,
    previewError: null,
    previewLoading: false,
    previewExpired: false,
    stalePool: false,
    walletConnected: true,
    walletSupported: true,
    operationState,
    addMode,
  });

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={onClose} style={styles.backButton} hitSlop={8}>
          <MaterialIcons name="arrow-back" size={24} color={METEORA_COLORS.text} />
        </Pressable>
        <Text style={styles.title}>Review</Text>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        {blockerMessage ? (
          <View style={styles.noticeStrip}>
            <Text style={styles.noticeTitle}>Action required</Text>
            <Text style={styles.noticeMessage}>{blockerMessage}</Text>
          </View>
        ) : null}
        
        {preview?.warnings?.map((w, i) => (
          <View key={i} style={styles.noticeStrip}>
            <Text style={styles.noticeTitle}>{w.blocking ? 'Action required' : 'Check before signing'}</Text>
            <Text style={styles.noticeMessage}>{w.message}</Text>
          </View>
        ))}

        {preview ? (
          <View style={styles.rows}>
            <DetailRow label="You put in" value={putIn} />
            <DetailRow label="Range" value={executableRange} />
            <DetailRow label="Shape" value={shape} />
            {effectiveCosts.length === 0 ? (
              <Text style={styles.dimText}>Cost estimate unavailable</Text>
            ) : (
              <>
                {otherCosts.map((cost, i) => (
                  <DetailRow 
                    key={i} 
                    label={cost.label} 
                    value={cost.value} 
                    subValue={cost.refundable ? 'comes back' : undefined} 
                  />
                ))}
                <View style={styles.setAsideRow}>
                  <Text style={styles.setAsideLabel}>Set aside</Text>
                  <View style={styles.detailValueContainer}>
                    <Text style={styles.setAsideValue}>{nativeReserve}</Text>
                    <Text style={styles.detailSubValue}>{refundableSum} comes back</Text>
                  </View>
                </View>
              </>
            )}
          </View>
        ) : (
          <Text style={styles.dimText}>Preview unavailable. Go back and review again.</Text>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <SwipeToConfirm
          label={cta.label}
          accent="accent"
          disabled={isConfirmDisabled}
          onComplete={onConfirm}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: METEORA_COLORS.border,
  },
  backButton: { marginRight: 12 },
  title: { color: METEORA_COLORS.text, fontSize: 18, fontWeight: '800' },
  scroll: { flex: 1 },
  content: { padding: 16, gap: 16 },
  noticeStrip: { gap: 2 },
  noticeTitle: { color: METEORA_COLORS.text, fontWeight: '800', fontSize: 14 },
  noticeMessage: { color: METEORA_COLORS.textDim, fontSize: 14 },
  rows: { gap: 12 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  detailLabel: { color: METEORA_COLORS.textDim, fontSize: 14 },
  detailValueContainer: { alignItems: 'flex-end' },
  detailValue: { color: METEORA_COLORS.text, fontFamily: 'monospace', fontSize: 14 },
  detailSubValue: { color: METEORA_COLORS.textDim, fontSize: 12 },
  setAsideRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 8 },
  setAsideLabel: { color: METEORA_COLORS.text, fontWeight: '800', fontSize: 14 },
  setAsideValue: { color: METEORA_COLORS.text, fontWeight: '800', fontFamily: 'monospace', fontSize: 14 },
  dimText: { color: METEORA_COLORS.textDim, fontSize: 14 },
  footer: { padding: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: METEORA_COLORS.border },
});
"""
with open("apps/hybrid-expo/features/meteora/components/MeteoraPositionReviewStep.tsx", "w") as f:
    f.write(step_code)

fpath = "apps/hybrid-expo/features/meteora/MeteoraPoolPhaseTwoScreen.tsx"
with open(fpath, "r") as f:
    content = f.read()

# 1. 替换导入
content = content.replace(
    "import { MeteoraPositionReviewSheet } from '@/features/meteora/components/meteora-position-review-sheet';",
    "import { MeteoraPositionReviewStep } from '@/features/meteora/components/MeteoraPositionReviewStep';"
)

# 2. 修改 actionSheet
old_actionSheet = """  const actionSheet = (
    <View style={styles.orderSheet}>
      {activeTab === 'position' ? ("""
new_actionSheet = """  const actionSheet = (
    <View style={styles.orderSheet}>
      {review ? (
        <MeteoraPositionReviewStep
          pool={review.pool ?? null}
          preview={review.preview ?? null}
          strategy={review.strategy ?? 'spot'}
          amountX={review.amountX ?? ''}
          amountY={review.amountY ?? ''}
          addMode={review.addMode ?? false}
          confirmDisabled={!reviewCurrent}
          blockerMessage={reviewBlocker}
          costs={review.costs}
          onClose={() => setReview(null)}
          onConfirm={handleConfirmReview}
          operationState={operationState}
        />
      ) : activeTab === 'position' ? ("""
content = content.replace(old_actionSheet, new_actionSheet)

# 3. 隐藏原有的 reviewCtaButton
content = content.replace("{reviewCtaButton}", "{!review && reviewCtaButton}")

# 4. 删除原有的 MeteoraPositionReviewSheet 挂载点
content = re.sub(r'<MeteoraPositionReviewSheet[^>]+/>', '', content)

with open(fpath, "w") as f:
    f.write(content)

# 删除旧文件
if os.path.exists("apps/hybrid-expo/features/meteora/components/meteora-position-review-sheet.tsx"):
    os.remove("apps/hybrid-expo/features/meteora/components/meteora-position-review-sheet.tsx")

print("[+] Refactored MeteoraPositionReviewStep successfully.")
