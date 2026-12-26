import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ActionTray } from '@/components/ui/ActionTray';
import type {
  Holding,
  WalletHoldings,
  WalletMeteoraPosition,
  WalletSummary,
} from '@myboon/shared/wallet-summary';
import type { MovePrefill } from '../move-prefill';
import type { WalletProfileLauncher } from '@/features/perps/profile/launcher';
import type { WalletProtocolId } from '../wallet.types';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { assetOwnership, units, type Asset, type Contribution } from '../asset-ownership';
import { Link, h, usd } from '../app-view/HoldingCards';
import type { MeteoraPoolMeta } from '../app-view/meteora-positions-view';

const sourceLabel: Record<WalletProtocolId, string> = {
  spot: 'Wallet',
  meteora: 'Meteora',
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
  polymarket: 'Polymarket',
};
const sourceColor: Record<WalletProtocolId, string> = {
  spot: '#AC86FA',
  meteora: c.gold,
  phoenix: '#F28C60',
  pacifica: c.positive,
  polymarket: '#5EA1FF',
};
const sourceKey = (source: Contribution) => `${source.id}:${source.position?.address ?? ''}`;
const sourceAmount = (source: Contribution, decimals: number) => units(source.quantityRaw, decimals);
const percent = (part: string, total: string) => {
  const n = BigInt(part);
  const d = BigInt(total);
  return d === 0n ? 0 : Number((n * 10_000n) / d) / 100;
};

type Props = {
  profile: WalletProfileLauncher;
  summary: WalletSummary | null;
  holdings: WalletHoldings | null;
  positions: WalletMeteoraPosition[] | null;
  model?: ReturnType<typeof assetOwnership> | null;
  focus?: string | null;
  toggle?: (id: string) => void;
  meta: ReadonlyMap<string, MeteoraPoolMeta>;
  truncated: boolean;
  stale: ReadonlySet<WalletProtocolId>;
  refreshing: ReadonlySet<WalletProtocolId>;
  hidden: boolean;
  identity: string;
  renderTokens?: (items: Holding[], open?: (item: Holding) => void) => ReactNode;
  onWalletToken: (item: Holding) => void;
  onOpenMove: (prefill: MovePrefill) => void;
  onOpenApp: (id: WalletProtocolId) => void;
  onRetry: () => void;
};

export function AssetHoldings({
  profile,
  summary,
  holdings,
  positions,
  meta,
  model: provided,
  focus,
  toggle,
  truncated,
  stale,
  refreshing,
  hidden,
  identity,
  renderTokens,
  onWalletToken,
  onOpenMove,
  onOpenApp,
  onRetry,
}: Props) {
  const router = useRouter();
  const [selectedKey, selectKey] = useState<string | null>(null);
  const [selectedSource, selectSource] = useState<string | null>(null);
  const model =
    provided ?? (summary ? assetOwnership(summary, holdings, positions, meta, truncated, stale) : null);
  const selected = model?.assets.find((asset) => asset.item.assetKey === selectedKey) ?? null;
  const selectedContribution =
    selected?.sources.find((source) => sourceKey(source) === selectedSource) ?? null;

  useEffect(() => {
    selectKey(null);
    selectSource(null);
  }, [identity]);

  useEffect(() => {
    if (!selectedKey) return;
    const current = model?.assets.find((asset) => asset.item.assetKey === selectedKey);
    if (!current) {
      selectKey(null);
      selectSource(null);
      return;
    }
    if (!current.sources.some((source) => sourceKey(source) === selectedSource)) {
      const preferred = current.sources.find((source) => source.id === 'spot') ?? current.sources[0];
      selectSource(preferred ? sourceKey(preferred) : null);
    }
  }, [identity, model, selectedKey, selectedSource]);

  const loading = refreshing.size > 0;
  const blocked = (id: WalletProtocolId) => stale.has(id) || refreshing.has(id);
  const openAsset = (item: Holding) => {
    const asset = model?.assets.find((candidate) => candidate.item.assetKey === item.assetKey);
    if (!asset) return;
    const only = asset.sources.length === 1 ? asset.sources[0] : undefined;
    if (only?.id === 'spot' && asset.wallet && only.availableRaw !== null && !blocked('spot')) {
      onWalletToken(asset.wallet);
      return;
    }
    const preferred = asset.sources.find((source) => source.id === 'spot') ?? asset.sources[0];
    selectKey(item.assetKey);
    selectSource(preferred ? sourceKey(preferred) : null);
  };

  const canUseSource = (asset: Asset, source: Contribution) => {
    if (blocked(source.id)) return false;
    if (source.id === 'spot') return !!asset.wallet && source.availableRaw !== null;
    if (source.usd === null) return false;
    if (source.id === 'phoenix')
      return summary?.apps.phoenix.status === 'ok' && source.availableRaw !== null && BigInt(source.availableRaw) > 0n;
    if (source.id === 'polymarket')
      return summary?.apps.polymarket.status === 'ok' && source.availableRaw !== null;
    return false;
  };

  const openSource = (asset: Asset, source: Contribution) => {
    if (blocked(source.id)) return;
    if (source.id !== 'meteora' && !canUseSource(asset, source)) return;
    if (source.id === 'spot' && asset.wallet) {
      selectKey(null);
      selectSource(null);
      onWalletToken(asset.wallet);
    } else if (source.id === 'phoenix' || source.id === 'polymarket') {
      selectKey(null);
      selectSource(null);
      onOpenMove({ from: source.id });
    } else if (source.id === 'meteora' && source.position) {
      selectKey(null);
      selectSource(null);
      router.push({
        pathname: '/markets/meteora/positions',
        params: {
          poolAddress: source.position.poolAddress,
          positionAddress: source.position.address,
          action: 'manage',
        },
      });
    }
  };

  const positionResiduals =
    model?.residuals.filter((residual) => residual.id === 'phoenix' || residual.id === 'polymarket') ?? [];
  const otherResiduals =
    model?.residuals.filter((residual) => residual.id !== 'phoenix' && residual.id !== 'polymarket') ?? [];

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
        renderTokens(model?.assets.map((asset) => asset.item) ?? [], openAsset)
      ) : (
        <Text style={h.note}>Token rows unavailable</Text>
      )}
      {model?.assets.some((asset) => asset.partial) && (
        <Text style={h.note}>Some asset values have partial source coverage.</Text>
      )}
      <Modal
        transparent
        visible={!!selected}
        animationType="none"
        onRequestClose={() => {
          selectKey(null);
          selectSource(null);
        }}
      >
        <ActionTray
          visible={!!selected}
          title={
            selected ? `${selected.item.symbol ?? selected.item.mint.slice(0, 8)} sources` : 'Asset sources'
          }
          onDismiss={() => {
            selectKey(null);
            selectSource(null);
          }}
          compact
        >
          {selected && (
            <View style={{ gap: 8, padding: 12, borderRadius: 12, backgroundColor: c.card }}>
              <View style={h.row}>
                <Text style={h.label}>{selected.item.symbol ?? selected.item.mint.slice(0, 8)}</Text>
                <Link
                  press={() => {
                    selectKey(null);
                    selectSource(null);
                  }}
                >
                  Done
                </Link>
              </View>
              <Text style={h.note}>
                {hidden ? '••••' : units(selected.item.quantityRaw, selected.item.decimals)} ·{' '}
                {hidden
                  ? '••••'
                  : usd(selected.item.valueUsd === null ? null : Number(selected.item.valueUsd))}
                {selected.partial ? ' · Partial coverage' : ''}
              </Text>
              {!hidden && (
                <View
                  accessibilityRole="summary"
                  accessibilityLabel={`${selected.sources.length} asset sources`}
                  style={{
                    flexDirection: 'row',
                    height: 7,
                    borderRadius: 4,
                    overflow: 'hidden',
                    backgroundColor: c.border,
                  }}
                >
                  {selected.sources.map((source) => {
                    const width = percent(source.quantityRaw, selected.item.quantityRaw);
                    return (
                      <View
                        key={sourceKey(source)}
                        style={{ width: `${width}%`, backgroundColor: sourceColor[source.id] }}
                      />
                    );
                  })}
                </View>
              )}
              <Text style={h.note}>Sources</Text>
              {selected.sources.map((source) => {
                const active = sourceKey(source) === selectedSource;
                return (
                  <Pressable
                    key={sourceKey(source)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => selectSource(sourceKey(source))}
                    style={[h.row, { paddingVertical: 5, opacity: active ? 1 : 0.72 }]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={h.note}>{sourceLabel[source.id]}</Text>
                      {source.position && (
                        <Text style={h.note}>
                          Position {source.position.address.slice(0, 6)}…{source.position.address.slice(-4)}
                        </Text>
                      )}
                    </View>
                    <Text style={h.note}>
                      {hidden
                        ? '••••'
                        : `${sourceAmount(source, selected.item.decimals)} · ${source.usd === null ? 'Unpriced' : usd(source.usd)}`}
                    </Text>
                  </Pressable>
                );
              })}
              {selectedContribution && (
                <View style={{ gap: 5 }}>
                  <Text style={h.note}>
                    {selectedContribution.id === 'meteora'
                      ? `In position · ${hidden ? '••••' : sourceAmount(selectedContribution, selected.item.decimals)}`
                      : selectedContribution.id === 'phoenix'
                        ? `Available · ${hidden ? '••••' : selectedContribution.availableRaw === null ? '—' : units(selectedContribution.availableRaw, 6) + ' USDC'}`
                        : canUseSource(selected, selectedContribution)
                          ? `Available · ${hidden ? '••••' : selectedContribution.id === 'spot' ? sourceAmount(selectedContribution, selected.item.decimals) : usd(selectedContribution.usd)}`
                          : 'Available amount unavailable'}
                  </Text>
                  {selectedContribution.id === 'meteora' && selectedContribution.position ? (
                    <Link
                      disabled={blocked('meteora')}
                      press={() => openSource(selected, selectedContribution)}
                    >
                      Open exact position ↗
                    </Link>
                  ) : selectedContribution.id === 'phoenix' || canUseSource(selected, selectedContribution) ? (
                    <Link
                      disabled={!canUseSource(selected, selectedContribution)}
                      press={() => openSource(selected, selectedContribution)}
                    >
                      {selectedContribution.id === 'spot'
                        ? 'Open Wallet token actions'
                        : `Move from ${sourceLabel[selectedContribution.id]}`}
                    </Link>
                  ) : (
                    <Text style={h.note}>No spendable amount is available from this source.</Text>
                  )}
                </View>
              )}
            </View>
          )}
        </ActionTray>
      </Modal>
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
