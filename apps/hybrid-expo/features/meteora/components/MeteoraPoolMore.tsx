/**
 * MeteoraPoolMore — the pool detail's More section (#1123), drawn from the
 * mock frame `Pool detail > more` (docs/design/meteora.mock.html, commit
 * 6c55825c):
 *
 * - plain labelled rows in the 16 dp screen margin: Fees (base, dynamic now,
 *   max, protocol), Farm and rewards, Tokens (with their reserves, no
 *   boxes), Turnover for the chosen window, Pool;
 * - 28px rows per fact; 40px rows only where a tap does something — the two
 *   token rows and the pool Address row copy their address ("Copied"
 *   feedback via useCopyAddress), and "Open on meteora.ag" opens
 *   `https://www.meteora.ag/dlmm/<pool address>` in the system browser;
 * - no fee/farm/turnover tap targets: those rows are plain facts.
 *
 * Data comes from buildMeteoraPoolMore (meteora.pool-more.ts, pure,
 * unit-tested). The section renders under the fee line and pushes the chart
 * down; the fee line's More toggle itself lives in MeteoraPoolNumbers.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import * as WebBrowser from 'expo-web-browser';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { TokenIcon } from '@/components/TokenIcon';
import { METEORA_SCREEN_MARGIN } from '@/features/meteora/meteora.layout';
import { buildMeteoraPoolMore } from '@/features/meteora/meteora.pool-more';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import { useCopyAddress } from '@/features/wallet/components/useCopyAddress';
import { mintRef, useTokenIdentities } from '@/lib/token-identity';

import type { MeteoraPoolDetail, MeteoraWindow } from '@myboon/shared/meteora';

export interface MeteoraPoolMoreProps {
  pool: MeteoraPoolDetail;
  /** The chosen reading window (#1091); the turnover row follows it. */
  window: MeteoraWindow;
  /** The two tokens' resolved icon URLs; a letter dot when none resolved. */
  iconX: string | null;
  iconY: string | null;
  /** Changes on a screen data reload, to retry a failed token icon. */
  iconReloadKey: number;
}

const COPY_KEY_TOKEN_X = 'more-token-x';
const COPY_KEY_TOKEN_Y = 'more-token-y';
const COPY_KEY_POOL = 'more-pool-address';

export function MeteoraPoolMore({ pool, window, iconX, iconY, iconReloadKey }: MeteoraPoolMoreProps) {
  // Reward symbols come from the same identity store that feeds the token
  // icons; a mint it does not know falls back to its short address.
  const rewardMintRefs = useMemo(() => {
    if (!pool.hasFarm) return [];
    return [pool.rewardMintX, pool.rewardMintY]
      .filter((mint): mint is string => !!mint)
      .map((mint) => mintRef(mint));
  }, [pool]);
  const rewardIdentities = useTokenIdentities(rewardMintRefs);
  const model = useMemo(
    () => buildMeteoraPoolMore(pool, window, (mint) => rewardIdentities.get(mintRef(mint))?.symbol ?? null),
    [pool, window, rewardIdentities],
  );
  const { copiedKey, handleCopy } = useCopyAddress();

  return (
    <View style={styles.section}>
      <Text style={styles.groupHeader}>Fees</Text>
      {model.feeRows.map((row) => (
        <View key={row.key} style={styles.row}>
          <Text style={styles.rowKey}>{row.key}</Text>
          <Text style={styles.rowValue} selectable>
            {row.value}
          </Text>
        </View>
      ))}

      <Text style={styles.groupHeader}>Farm and rewards</Text>
      <View style={styles.row}>
        <Text style={styles.rowKey}>{model.farmRow.key}</Text>
        <Text style={styles.rowValue} selectable>
          {model.farmRow.value}
        </Text>
      </View>

      <View style={styles.tokensHeader}>
        <Text style={styles.groupHeaderLike}>Tokens</Text>
        <Text style={styles.tokensCaption}>in the pool</Text>
      </View>
      {model.tokenRows.map((row, tokenIndex) => {
        const isTokenX = tokenIndex === 0;
        const copyKey = isTokenX ? COPY_KEY_TOKEN_X : COPY_KEY_TOKEN_Y;
        const copied = copiedKey === copyKey;
        return (
          <Pressable
            key={row.fullAddress}
            onPress={() => void handleCopy(copyKey, row.fullAddress)}
            accessibilityRole="button"
            accessibilityLabel={`Copy ${row.symbol} mint address, ${row.shortAddress}`}
            style={styles.rowTap}
          >
            <TokenIcon
              identity={{ iconUrl: isTokenX ? iconX : iconY }}
              venueIconUrl={(isTokenX ? pool.tokenX : pool.tokenY).iconUrl}
              letter={row.symbol}
              size={20}
              reloadKey={iconReloadKey}
            />
            <Text style={styles.tokenSymbol}>{row.symbol}</Text>
            {row.verified ? (
              <MaterialIcons name="check" size={14} color={METEORA_COLORS.text} />
            ) : null}
            <Text style={styles.tokenAddress}>{row.shortAddress}</Text>
            {copied ? (
              <Text style={styles.copiedMark}>Copied</Text>
            ) : (
              <MaterialIcons name="content-copy" size={14} color={METEORA_COLORS.textDim} />
            )}
            <Text style={styles.rowValue} selectable>
              {row.reserveLabel}
            </Text>
          </Pressable>
        );
      })}

      <View style={styles.turnoverRow}>
        <Text style={styles.rowKey}>{model.turnoverRow.key}</Text>
        <Text style={styles.rowValue} selectable>
          {model.turnoverRow.value}
        </Text>
      </View>

      <Text style={styles.groupHeader}>Pool</Text>
      <Pressable
        onPress={() => void handleCopy(COPY_KEY_POOL, pool.address)}
        accessibilityRole="button"
        accessibilityLabel={`Copy pool address, ${model.addressShort}`}
        style={styles.rowTap}
      >
        <Text style={styles.rowKey}>Address</Text>
        <Text style={styles.tokenAddress}>{model.addressShort}</Text>
        {copiedKey === COPY_KEY_POOL ? (
          <Text style={styles.copiedMark}>Copied</Text>
        ) : (
          <MaterialIcons name="content-copy" size={14} color={METEORA_COLORS.textDim} />
        )}
      </Pressable>
      <View style={styles.row}>
        <Text style={styles.rowKey}>Created</Text>
        <Text style={styles.rowValue} selectable>
          {model.createdValue}
        </Text>
      </View>
      <Pressable
        onPress={() => void WebBrowser.openBrowserAsync(model.explorerUrl)}
        accessibilityRole="link"
        accessibilityLabel="Open this pool on meteora.ag"
        style={styles.rowTap}
      >
        <Text style={styles.linkRowLabel}>Open on meteora.ag</Text>
        <MaterialIcons name="open-in-new" size={14} color={METEORA_COLORS.accent} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: METEORA_SCREEN_MARGIN,
    paddingBottom: 10,
  },
  groupHeader: {
    height: 24,
    lineHeight: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: METEORA_COLORS.border,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    color: METEORA_COLORS.textFaint,
    textTransform: 'uppercase',
  },
  groupHeaderLike: {
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    color: METEORA_COLORS.textFaint,
    textTransform: 'uppercase',
  },
  tokensHeader: {
    height: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: METEORA_COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tokensCaption: {
    flex: 1,
    textAlign: 'right',
    fontSize: 11,
    color: METEORA_COLORS.textFaint,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 28,
  },
  rowTap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
  },
  rowKey: {
    flex: 1,
    fontSize: 12,
    color: METEORA_COLORS.textDim,
  },
  rowValue: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '600',
    color: METEORA_COLORS.text,
    textAlign: 'right',
  },
  tokenSymbol: {
    fontSize: 14,
    fontWeight: '600',
    color: METEORA_COLORS.text,
  },
  tokenAddress: {
    fontFamily: 'monospace',
    fontSize: 12,
    color: METEORA_COLORS.textDim,
  },
  copiedMark: {
    fontSize: 11,
    fontWeight: '600',
    color: METEORA_COLORS.accent,
  },
  turnoverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 28,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: METEORA_COLORS.border,
  },
  linkRowLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: METEORA_COLORS.accent,
  },
});
