import { type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Holding, WalletSummary } from '@myboon/shared/wallet-summary';
import type { WalletProfileLauncher } from '@/features/perps/profile/launcher';
import type { WalletProtocolId } from '../wallet.types';
import { swapTheme as c } from '@/features/swap/swap.theme';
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
  focus?: string | null;
  toggle?: (id: string) => void;
  truncated: boolean;
  refreshing: ReadonlySet<WalletProtocolId>;
  hidden: boolean;
  renderTokens?: (items: Holding[], open?: (item: Holding) => void) => ReactNode;
  onAsset: (item: Holding) => void;
  onOpenApp: (id: WalletProtocolId) => void;
  onRetry: () => void;
};

export function AssetHoldings({
  profile,
  summary,
  model,
  poolDetails,
  focus,
  toggle,
  truncated,
  refreshing,
  hidden,
  renderTokens,
  onAsset,
  onOpenApp,
  onRetry,
}: Props) {
  const loading = refreshing.size > 0;
  const positionResiduals =
    model?.residuals.filter((residual) => residual.id === 'phoenix' || residual.id === 'polymarket') ?? [];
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
          {positionResiduals.map((residual, index) => (
            <View key={index} style={h.row}>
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
              <Pressable
                accessibilityRole="button"
                disabled={hidden || !residual.usd}
                onPress={() => toggle?.(residual.id)}
              >
                <Text style={[h.label, focus === residual.id && { color: c.gold }]}>
                  {hidden ? '••••' : usd(residual.usd)}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {pool && poolDetails && (
        <View>
          <Pressable
            accessibilityRole="button"
            disabled={!pool.usd}
            onPress={() => toggle?.('meteora')}
          >
            <Text accessibilityLiveRegion="polite" style={[h.note, focus === 'meteora' && { color: c.gold }]}>
              {poolDetails.state === 'loading' ? 'Loading Meteora token details…' : 'Meteora token details unavailable'}
              {' · '}{usd(pool.usd)}
            </Text>
          </Pressable>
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
          {otherResiduals.map((residual, index) => (
            <Pressable
              key={`${residual.id}:${residual.reason}:${index}`}
              accessibilityRole="button"
              disabled={hidden || !residual.usd}
              onPress={() => toggle?.(residual.id)}
            >
              <Text style={[h.note, focus === residual.id && { color: c.gold }]}>
                {sourceLabel[residual.id]} · {residual.reason} · {hidden ? '••••' : usd(residual.usd)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
