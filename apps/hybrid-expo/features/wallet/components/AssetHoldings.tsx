import { type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Holding, WalletSummary } from '@myboon/shared/wallet-summary';
import type { WalletProfileLauncher } from '@/features/perps/profile/launcher';
import type { WalletProtocolId } from '../wallet.types';
import { residualId, valueTarget, type Allocation } from './holding-allocation';
import type { assetOwnership } from '../asset-ownership';
import type { PoolDetailStatus } from '../app-view/useMeteoraPoolsMeta';
import { Link, h, usd } from '../app-view/HoldingCards';

const sourceLabel: Record<WalletProtocolId, string> = {
  spot: 'Wallet',
  meteora: 'Meteora',
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
  polymarket: 'Polymarket',
};
type Props = {
  profile: WalletProfileLauncher;
  summary: WalletSummary | null;
  model: ReturnType<typeof assetOwnership> | null;
  poolDetails?: PoolDetailStatus;
  allocation: Allocation;
  truncated: boolean;
  refreshing: ReadonlySet<WalletProtocolId>;
  hidden: boolean;
  renderTokens?: (items: Holding[], open?: (item: Holding) => void) => ReactNode;
  onAsset: (item: Holding) => void;
  onOpenApp: (id: WalletProtocolId) => void;
  onRetry: () => void;
};

function ResidualValue({ allocation, id, label, note, live }: {
  allocation?: Allocation;
  id: string;
  label: string;
  note?: boolean;
  live?: boolean;
}) {
  const segment = allocation?.segments.get(id);
  const pin = valueTarget(allocation, id, note ? label : segment?.name + ', ' + label);
  const tint = segment && allocation?.focus === id ? segment.color : null;
  return (
    <Pressable
      key={allocation?.pressKey(id)}
      accessibilityRole="button"
      {...pin}
      disabled={!pin}
      style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', maxWidth: '100%' }}
    >
      <Text accessibilityLiveRegion={live ? 'polite' : undefined} style={[note ? h.note : h.label, tint && { color: tint }]}>
        {label}
      </Text>
      {segment && <Text style={[h.note, { color: segment.color }]}>● {segment.share}</Text>}
    </Pressable>
  );
}

export function AssetHoldings({
  profile,
  summary,
  model,
  poolDetails,
  allocation,
  truncated,
  refreshing,
  hidden,
  renderTokens,
  onAsset,
  onOpenApp,
  onRetry,
}: Props) {
  const loading = refreshing.size > 0;
  const visible = hidden ? undefined : allocation;
  function highlight(id: string) {
    const tone = visible?.segments.get(id)?.color;
    return tone && visible?.focus === id ? { backgroundColor: tone + '22', borderRadius: 12 } : undefined;
  }
  const positionResiduals =
    model?.residuals
      .filter((row) => row.id === 'phoenix' || row.id === 'polymarket')
      .map((row) => ({ ...row, key: residualId(model, row.id) })) ?? [];
  const pool = !hidden && poolDetails && model?.residuals.find((row) => row.id === 'meteora');
  const otherResiduals = model?.residuals.filter(
    (row) => row !== pool && row.id !== 'phoenix' && row.id !== 'polymarket',
  ) ?? [];

  if (!summary) {
    return (
      <View style={{ gap: 8 }}>
        <Text style={h.note}>{loading ? 'Loading asset sources…' : 'Asset sources unavailable'}</Text>
        {!loading && <Link press={onRetry}>Retry asset sources</Link>}
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      {loading && <Text style={h.note}>Refreshing asset sources…</Text>}
      {truncated && <Text style={h.note}>Some source coverage is incomplete.</Text>}
      {renderTokens ? (
        renderTokens(model?.assets.map((asset) => asset.item) ?? [], onAsset)
      ) : (
        <Text style={h.note}>Token rows unavailable</Text>
      )}
      {model?.assets.some((asset) => asset.partial) && (
        <Text style={h.note}>Some asset values have partial source coverage.</Text>
      )}
      {positionResiduals.length > 0 && (
        <View accessibilityRole="summary" accessibilityLabel="Open positions" style={{ gap: 5 }}>
          <Text style={h.label}>Open positions</Text>
          {positionResiduals.map((residual) => (
            <View key={residual.key} style={[h.row, highlight(residual.key)]}>
              {residual.id === 'phoenix' ? (
                <Pressable
                  ref={profile.asset}
                  accessibilityRole="button"
                  accessibilityLabel={'Phoenix positions · ' + residual.reason}
                  onPress={() => profile.open('asset')}
                  style={({ pressed }) => ({
                    minHeight: 44, maxWidth: '100%', justifyContent: 'center', opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <Text style={h.link}>{'Phoenix · ' + residual.reason + ' ↗'}</Text>
                </Pressable>
              ) : (
                <Link press={() => onOpenApp(residual.id)}>
                  {sourceLabel[residual.id] + ' · ' + residual.reason + ' ↗'}
                </Link>
              )}
              <ResidualValue allocation={visible} id={residual.key} label={hidden ? '••••' : usd(residual.usd)} />
            </View>
          ))}
        </View>
      )}
      {pool && poolDetails && (
        <View style={highlight(pool.id)}>
          <ResidualValue
            allocation={visible}
            id={pool.id}
            label={(poolDetails.state === 'loading' ? 'Loading Meteora token details…' : 'Meteora token details unavailable')
              + ' · ' + usd(pool.usd)}
            live
            note
          />
          {poolDetails.state === 'failed' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry pool details"
              style={{ minHeight: 44, justifyContent: 'center' }}
              onPress={poolDetails.retry}
            >
              <Text style={h.link}>Retry pool details</Text>
            </Pressable>
          )}
        </View>
      )}
      {otherResiduals.length > 0 && (
        <View style={{ gap: 4 }}>
          <Text style={h.note}>Unmatched coverage</Text>
          {otherResiduals.map((residual) => (
            <View key={residual.id} style={highlight(residual.id)}>
              <ResidualValue
                allocation={visible}
                id={residual.id}
                label={sourceLabel[residual.id] + ' · ' + residual.reason + ' · ' + (hidden ? '••••' : usd(residual.usd))}
                note
              />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
