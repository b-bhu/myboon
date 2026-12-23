import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useWallet } from '@/hooks/useWallet';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import { MarketActionSheet } from '../markets/MarketScreen';
import { semantic, tokens } from '@/theme';
import { METEORA_COLORS as c } from '../meteora/meteora.theme';
import {
  getPhoenixExecutionReadiness,
  placePhoenixOrder,
  type PhoenixExecutionContext,
} from './phoenix.execution';
import type { PhoenixMarket } from './phoenix.api';

type Side = 'long' | 'short';
type OrderType = 'market' | 'limit';
type AmountMode = 'usd' | 'base';

export function PhoenixTrade({ market }: { market: PhoenixMarket }) {
  const insets = useSafeAreaInsets();
  const wallet = useWallet();
  const connect = useConnectionSheet('solana');
  const [owner, setOwner] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const attempt = useRef(0);
  const [token, setToken] = useState(0);
  const session = JSON.stringify([wallet.sessionKey, wallet.address]);
  const phoenixSignAndSendTransaction = useMemo<NonNullable<
    PhoenixExecutionContext['signAndSendTransaction']
  > | null>(() => {
    if (typeof wallet.signAndSendTransaction !== 'function') return null;

    return async (transaction) => {
      const result = await (
        wallet.signAndSendTransaction as (tx: unknown, minContextSlot?: number) => Promise<unknown>
      )(transaction, 0);

      if (typeof result === 'string') return result;
      if (result !== null && typeof result === 'object') {
        const signature = (result as { signature?: unknown }).signature;
        if (typeof signature === 'string') return signature;
      }
      throw new Error('Phoenix wallet did not return a transaction signature');
    };
  }, [wallet.signAndSendTransaction]);

  const readiness = useMemo(
    () =>
      getPhoenixExecutionReadiness({
        connected: wallet.connected,
        address: wallet.address,
        source: wallet.source,
        isPreparing: wallet.isPreparing,
        signAndSendTransaction: phoenixSignAndSendTransaction,
      }),
    [wallet.connected, wallet.address, wallet.source, wallet.isPreparing, phoenixSignAndSendTransaction],
  );

  const canTrade = readiness.canTrade && Boolean(wallet.connection);
  useEffect(() => {
    if (!canTrade || owner !== session) setOwner(null);
    if (connected && canTrade) {
      setOwner(session);
      setConnected(false);
    }
  }, [canTrade, connected, session, owner]);
  useEffect(() => {
    if (!connected) return;
    const timer = setTimeout(() => setConnected(false), 5000);
    return () => clearTimeout(timer);
  }, [connected]);
  function trade() {
    if (!market.tradeable) return;
    if (canTrade) setOwner(session);
    else {
      setToken(++attempt.current);
      connect.open('solana');
    }
  }
  return (
    <>
      <View
        style={{
          backgroundColor: c.surface,
          paddingHorizontal: 14,
          paddingTop: 10,
          paddingBottom: Math.max(10, insets.bottom),
          borderTopWidth: 1,
          borderColor: c.border,
        }}
      >
        <Pressable
          accessibilityRole="button"
          disabled={!market.tradeable}
          accessibilityState={{ disabled: !market.tradeable }}
          onPress={trade}
          style={{
            borderRadius: 10,
            minHeight: 48,
            justifyContent: 'center',
            borderColor: c.accent,
            borderWidth: 1,
            opacity: market.tradeable ? 1 : 0.5,
          }}
        >
          <Text style={{ color: c.accent, textAlign: 'center', fontWeight: '600', fontSize: 15 }}>Trade</Text>
        </Pressable>
      </View>
      {connect.visible && (
        <ConnectionSheet
          externalOnly
          visible
          chain={connect.chain}
          onConnected={() => {
            if (attempt.current === token) setConnected(true);
          }}
          onClose={() => {
            if (attempt.current === token) {
              attempt.current++;
              connect.close();
            }
          }}
        />
      )}
      {canTrade && owner === session && market.tradeable && (
        <MarketActionSheet visible dismiss={() => setOwner(null)}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 16 }}>
            <Ticket key={session} {...{ market, wallet, readiness, phoenixSignAndSendTransaction }} />
          </ScrollView>
        </MarketActionSheet>
      )}
    </>
  );
}

function Ticket({
  market,
  wallet,
  readiness,
  phoenixSignAndSendTransaction,
}: {
  market: PhoenixMarket;
  wallet: ReturnType<typeof useWallet>;
  readiness: ReturnType<typeof getPhoenixExecutionReadiness>;
  phoenixSignAndSendTransaction: PhoenixExecutionContext['signAndSendTransaction'];
}) {
  const displayedPrice = market.markPrice;
  const symbol = market.symbol;
  const [side, setSide] = useState<Side>('long');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [amountMode, setAmountMode] = useState<AmountMode>('usd');
  const [amountText, setAmountText] = useState('');
  const [limitPriceText, setLimitPriceText] = useState('');
  const [tpslExpanded, setTpslExpanded] = useState(false);
  const [tpPriceText, setTpPriceText] = useState('');
  const [slPriceText, setSlPriceText] = useState('');
  const [ticketMessage, setTicketMessage] = useState<string | null>(null);
  const [ticketBusy, setTicketBusy] = useState(false);
  const amountValue = useMemo(() => {
    const value = Number.parseFloat(amountText);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }, [amountText]);

  const amountUsdc = useMemo(() => {
    if (amountMode === 'usd') return amountValue;
    return displayedPrice && displayedPrice > 0 ? amountValue * displayedPrice : 0;
  }, [amountMode, amountValue, displayedPrice]);

  const amountBase = useMemo(() => {
    if (amountMode === 'base') return amountValue;
    return displayedPrice && displayedPrice > 0 ? amountValue / displayedPrice : 0;
  }, [amountMode, amountValue, displayedPrice]);

  const estimatedFee = amountUsdc > 0 ? amountUsdc * (market?.fees.takerFee ?? 0) : 0;

  const handleSubmit = useCallback(async () => {
    if (!wallet.address || !market || amountUsdc <= 0 || amountBase <= 0) return;
    setTicketBusy(true);
    setTicketMessage(null);
    try {
      const context: PhoenixExecutionContext = {
        wallet: readiness.wallet,
        connection: wallet.connection as PhoenixExecutionContext['connection'],
        signAndSendTransaction: phoenixSignAndSendTransaction,
      };

      const result = await placePhoenixOrder(
        {
          venueId: 'phoenix',
          authority: wallet.address,
          symbol: market.venueSymbol,
          side,
          orderType,
          amountMode: 'base',
          amount: formatBaseQuantity(amountBase),
          limitPrice: orderType === 'limit' ? limitPriceText : undefined,
          slippageBps: 50,
        },
        context,
      );

      setTicketMessage(
        result.error
          ? 'Check your Phoenix orders before trying again.'
          : result.txSignature
            ? `Submitted: ${shortKey(result.txSignature)}`
            : 'Phoenix order submitted.',
      );
      if (result.status !== 'failed') {
        setAmountText('');
      }
    } catch {
      setTicketMessage(
        'Phoenix order could not be confirmed. Check your orders and positions before retrying.',
      );
    } finally {
      setTicketBusy(false);
    }
  }, [
    wallet.address,
    wallet.connection,
    market,
    amountUsdc,
    amountBase,
    side,
    orderType,
    limitPriceText,
    readiness.wallet,
    phoenixSignAndSendTransaction,
  ]);

  const primaryButton = useMemo(() => {
    if (!market?.tradeable) {
      return {
        label: 'Market Not Active',
        disabled: true,
        onPress: undefined,
      };
    }
    if (amountUsdc <= 0) {
      return {
        label: `Hold to ${side === 'long' ? 'Long' : 'Short'}`,
        disabled: true,
        onPress: undefined,
      };
    }
    if (amountBase <= 0) {
      return {
        label: 'Price Required',
        disabled: true,
        onPress: undefined,
      };
    }
    if (orderType === 'limit' && !limitPriceText.trim()) {
      return {
        label: 'Enter Limit Price',
        disabled: true,
        onPress: undefined,
      };
    }
    return {
      label: `${orderType === 'limit' ? 'Limit ' : ''}${side === 'long' ? 'Long' : 'Short'} $${amountUsdc.toFixed(0)}`,
      disabled: false,
      onPress: handleSubmit as (() => void) | undefined,
    };
  }, [market?.tradeable, amountUsdc, amountBase, side, orderType, limitPriceText, handleSubmit]);

  return (
    <View style={styles.orderSheet}>
      <View style={styles.sideToggle}>
        <Pressable
          style={[styles.sideBtn, side === 'long' && styles.sideBtnLongActive]}
          onPress={() => setSide('long')}
        >
          <Text style={[styles.sideBtnText, side === 'long' && styles.sideBtnTextLong]}>Long</Text>
        </Pressable>
        <Pressable
          style={[styles.sideBtn, side === 'short' && styles.sideBtnShortActive]}
          onPress={() => setSide('short')}
        >
          <Text style={[styles.sideBtnText, side === 'short' && styles.sideBtnTextShort]}>Short</Text>
        </Pressable>
      </View>

      <View style={styles.orderTypeRow}>
        <SegmentButton
          label="Market"
          active={orderType === 'market'}
          onPress={() => setOrderType('market')}
        />
        <SegmentButton
          label="Limit"
          active={orderType === 'limit'}
          onPress={() => {
            setOrderType('limit');
            if (!limitPriceText && displayedPrice) setLimitPriceText(displayedPrice.toFixed(2));
          }}
        />
      </View>

      {orderType === 'limit' && (
        <View style={styles.limitPriceSection}>
          <Text style={styles.amountLabel}>Limit Price (USD)</Text>
          <View style={styles.limitPriceRow}>
            <Text style={styles.inputPrefix}>$</Text>
            <TextInput
              style={styles.limitPriceInput}
              value={limitPriceText}
              onChangeText={(value) => setLimitPriceText(value.replace(/[^0-9.]/g, ''))}
              keyboardType="decimal-pad"
              placeholder={displayedPrice ? displayedPrice.toFixed(2) : '0'}
              placeholderTextColor={semantic.text.faint}
            />
          </View>
        </View>
      )}

      <View style={styles.amountSection}>
        <Pressable onPress={() => setAmountMode(amountMode === 'usd' ? 'base' : 'usd')}>
          <Text style={styles.amountLabel}>
            {amountMode === 'usd' ? 'Amount (USDC)' : `Amount (${market?.baseSymbol ?? symbol})`}
            {'  '}
            <Text style={styles.amountToggleHint}>tap to switch</Text>
          </Text>
        </Pressable>
        <View style={styles.amountRow}>
          {amountMode === 'usd' && <Text style={styles.inputPrefix}>$</Text>}
          <TextInput
            style={styles.amountInput}
            value={amountText}
            onChangeText={(value) => setAmountText(value.replace(/[^0-9.]/g, ''))}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={semantic.text.faint}
          />
          {amountMode === 'base' && <Text style={styles.inputSuffix}>{market?.baseSymbol ?? symbol}</Text>}
        </View>
        {amountUsdc > 0 && (
          <Text style={styles.amountSecondary}>
            {amountMode === 'usd'
              ? `~ ${amountBase.toFixed(4)} ${market?.baseSymbol ?? symbol}`
              : `~ $${amountUsdc.toFixed(2)}`}
          </Text>
        )}
      </View>

      <View style={styles.leverageRow}>
        <Text style={styles.availText}>$-- balance</Text>
        <Text style={styles.leverageText}>Phoenix ready</Text>
        <Text style={styles.availText}>max {market?.maxLeverage ?? '--'}x</Text>
      </View>

      {orderType === 'market' && (
        <View style={styles.tpslSection}>
          <Pressable style={styles.tpslHeader} onPress={() => setTpslExpanded(!tpslExpanded)}>
            <Text style={styles.tpslHeaderText}>Take Profit / Stop Loss</Text>
            <MaterialIcons
              name={tpslExpanded ? 'expand-less' : 'expand-more'}
              size={18}
              color={semantic.text.dim}
            />
          </Pressable>
          {tpslExpanded && (
            <View style={styles.tpslInputRow}>
              <View style={styles.tpslField}>
                <Text style={styles.tpslFieldLabel}>TP Price</Text>
                <TextInput
                  style={styles.tpslInput}
                  value={tpPriceText}
                  onChangeText={(value) => setTpPriceText(value.replace(/[^0-9.]/g, ''))}
                  placeholder="--"
                  placeholderTextColor={semantic.text.faint}
                  keyboardType="decimal-pad"
                />
              </View>
              <View style={styles.tpslField}>
                <Text style={[styles.tpslFieldLabel, styles.tpslFieldLabelSl]}>SL Price</Text>
                <TextInput
                  style={[styles.tpslInput, styles.tpslInputSl]}
                  value={slPriceText}
                  onChangeText={(value) => setSlPriceText(value.replace(/[^0-9.]/g, ''))}
                  placeholder="--"
                  placeholderTextColor={semantic.text.faint}
                  keyboardType="decimal-pad"
                />
              </View>
            </View>
          )}
        </View>
      )}

      <View style={styles.orderSummary}>
        <SummaryItem
          label="Size"
          value={amountUsdc > 0 ? `$${amountUsdc.toFixed(0)}` : '--'}
          sub={amountBase > 0 ? `${amountBase.toFixed(4)} ${market?.baseSymbol ?? symbol}` : undefined}
        />
        <SummaryItem label="Est. Fee" value={estimatedFee > 0 ? `$${estimatedFee.toFixed(3)}` : '--'} />
        <SummaryItem label="Liq. Price" value="--" align="right" tone="neg" />
      </View>

      <Pressable
        style={[
          styles.submitBtn,
          side === 'long' ? styles.submitLong : styles.submitShort,
          primaryButton.disabled && styles.submitDisabled,
        ]}
        disabled={primaryButton.disabled || ticketBusy}
        onPress={primaryButton.onPress}
      >
        {ticketBusy ? (
          <ActivityIndicator size="small" color="#fff" />
        ) : (
          <Text style={styles.submitText} numberOfLines={1}>
            {primaryButton.label}
          </Text>
        )}
      </Pressable>

      {ticketMessage && <Text style={styles.ticketMessage}>{ticketMessage}</Text>}
    </View>
  );
}
function SegmentButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={[styles.orderTypePill, active && styles.orderTypePillActive]} onPress={onPress}>
      <Text style={[styles.orderTypePillText, active && styles.orderTypePillTextActive]}>{label}</Text>
    </Pressable>
  );
}

function SummaryItem({
  label,
  value,
  sub,
  align = 'left',
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  align?: 'left' | 'right';
  tone?: 'pos' | 'neg';
}) {
  return (
    <View style={[styles.summaryItem, align === 'right' && { alignItems: 'flex-end' }]}>
      <Text style={styles.sumLabel}>{label}</Text>
      <Text style={[styles.sumVal, tone === 'pos' && styles.sumValPos, tone === 'neg' && styles.sumValNeg]}>
        {value}
      </Text>
      {sub && <Text style={styles.sumSubVal}>{sub}</Text>}
    </View>
  );
}

function shortKey(value: string): string {
  if (value.length <= 12) return value;
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function formatBaseQuantity(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  return value.toFixed(8).replace(/\.?0+$/, '');
}

const styles = StyleSheet.create({
  orderSheet: {
    gap: tokens.spacing.md,
    paddingBottom: tokens.spacing.sm,
  },
  sideToggle: {
    flexDirection: 'row',
    backgroundColor: semantic.background.surfaceRaised,
    borderRadius: 10,
    padding: 3,
    gap: 3,
  },
  sideBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 8,
  },
  sideBtnLongActive: {
    borderWidth: 1,
    borderColor: tokens.colors.viridian,
  },
  sideBtnShortActive: {
    borderWidth: 1,
    borderColor: tokens.colors.vermillion,
  },
  sideBtnText: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: semantic.text.dim,
    textTransform: 'uppercase',
  },
  sideBtnTextLong: {
    color: tokens.colors.viridian,
  },
  sideBtnTextShort: {
    color: tokens.colors.vermillion,
  },
  orderTypeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  orderTypePill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: tokens.radius.xs,
    borderWidth: 1,
    borderColor: semantic.border.muted,
  },
  orderTypePillActive: {
    borderColor: tokens.colors.primary,
    backgroundColor: 'transparent',
  },
  orderTypePillText: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xxs,
    fontWeight: '700',
    letterSpacing: 1,
    color: semantic.text.dim,
  },
  orderTypePillTextActive: {
    color: tokens.colors.primary,
  },
  limitPriceSection: {
    alignItems: 'center',
    gap: 4,
  },
  limitPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  limitPriceInput: {
    fontFamily: 'monospace',
    fontSize: 28,
    fontWeight: '700',
    color: semantic.text.primary,
    minWidth: 80,
    textAlign: 'center',
    padding: 0,
  },
  amountSection: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  amountLabel: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xxs,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: semantic.text.faint,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  inputPrefix: {
    fontFamily: 'monospace',
    fontSize: 22,
    fontWeight: '700',
    color: semantic.text.faint,
  },
  inputSuffix: {
    fontFamily: 'monospace',
    fontSize: 22,
    fontWeight: '700',
    color: semantic.text.faint,
    marginLeft: 4,
  },
  amountInput: {
    fontFamily: 'monospace',
    fontSize: 38,
    fontWeight: '700',
    color: semantic.text.primary,
    minWidth: 60,
    textAlign: 'center',
    padding: 0,
  },
  amountToggleHint: {
    fontSize: tokens.fontSize.xxs - 2,
    color: semantic.text.accent,
    letterSpacing: 0.5,
    textTransform: 'none',
  },
  amountSecondary: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    color: semantic.text.faint,
    letterSpacing: 0.5,
  },
  leverageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  availText: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    color: semantic.text.faint,
    letterSpacing: 0.5,
  },
  leverageText: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: tokens.colors.viridian,
  },
  leverageTextWarn: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
    letterSpacing: 0.5,
    color: tokens.colors.vermillion,
  },
  tpslSection: {
    borderWidth: 1,
    borderColor: semantic.border.muted,
    borderRadius: 8,
    overflow: 'hidden',
  },
  tpslHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: tokens.spacing.md,
    paddingVertical: tokens.spacing.sm,
  },
  tpslHeaderText: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: semantic.text.dim,
  },
  tpslInputRow: {
    flexDirection: 'row',
    gap: tokens.spacing.sm,
    paddingHorizontal: tokens.spacing.md,
    paddingBottom: tokens.spacing.md,
  },
  tpslField: {
    flex: 1,
  },
  tpslFieldLabel: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xxs,
    color: semantic.text.faint,
    marginBottom: 4,
  },
  tpslFieldLabelSl: {
    color: tokens.colors.vermillion,
  },
  tpslInput: {
    borderWidth: 1,
    borderColor: semantic.border.muted,
    borderRadius: 8,
    paddingHorizontal: tokens.spacing.sm,
    paddingVertical: 8,
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.sm,
    color: semantic.text.primary,
  },
  tpslInputSl: {
    borderColor: tokens.colors.vermillion,
  },
  tpslModalMsg: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xxs,
    color: tokens.colors.vermillion,
    textAlign: 'center',
  },
  orderSummary: {
    flexDirection: 'row',
    backgroundColor: semantic.background.surfaceRaised,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: semantic.border.muted,
    padding: tokens.spacing.md,
  },
  summaryItem: {
    flex: 1,
  },
  sumLabel: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xxs,
    color: semantic.text.faint,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  sumVal: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.sm,
    fontWeight: '700',
    color: semantic.text.primary,
  },
  sumValPos: {
    color: tokens.colors.viridian,
  },
  sumValNeg: {
    color: tokens.colors.vermillion,
  },
  sumSubVal: {
    marginTop: 3,
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xxs,
    color: semantic.text.faint,
  },
  submitBtn: {
    paddingVertical: 14,
    alignItems: 'center',
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  submitLong: {
    backgroundColor: tokens.colors.viridian,
  },
  submitShort: {
    backgroundColor: tokens.colors.vermillion,
  },
  submitDisabled: {
    opacity: 0.48,
  },
  submitText: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.sm,
    fontWeight: '900',
    color: '#fff',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  ticketMessage: {
    marginTop: tokens.spacing.sm,
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    lineHeight: 16,
    color: semantic.text.dim,
    textAlign: 'center',
  },
});
