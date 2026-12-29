import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { cents, depthMessages, estimateDepth, selectedBook, type DepthSelection } from '../catalog/selectedDepth';
import { ExecutionPreview } from './OrderbookView';
import { AmountInput } from '@/components/ui/AmountInput';
import type { BuyContext } from '../marketBuy';
import {
  buildComposerReview,
  clampLimitPrice,
  expiryText,
  gtdTimes,
  limitExpiration,
  maxCash,
  reviewComposerBuy,
  validGtd,
} from '@/features/polymarket/components/orderComposerMath';
import { getMinimumOrderGuardrail } from '@/features/polymarket/minimumOrderSize';
import type { PolymarketOrderGuardrail } from '@/features/polymarket/polymarketActivityState';
import { truncateUsd } from '@/features/polymarket/formatPolymarketMoney';
import { usePolymarketQuickAmounts } from '@/features/polymarket/usePolymarketQuickAmounts';
import { semantic, tokens } from '@/theme';

/**
 * Shared order composer (Polymarket redesign PRD §6) — one bottom sheet used by
 * every market type. Pilot: Yes/No detail behind the composerV2 flag.
 *
 * Market mode uses protected FOK, while a dated limit can cross the
 * selected ask ladder and leave a remainder open.
 * Copy is frozen per docs/mockups/polymarket-mockups.md.
 */

export type ComposerMode = 'market' | 'limit';

export interface OrderComposerSheetProps {
  /** Omitted only by the existing, non-preview composer. */
  buy?: BuyContext | null;
  rules?: ReactNode;
  visible: boolean;
  side: 'yes' | 'no';
  pickLabel?: string;
  question?: string | null;
  /** Current outcome price 0–1 (drives default limit price). */
  currentPrice: number | null;
  /** Preview routes only. Keep the exact asset, contract and tap price together. */
  selectedDepth?: DepthSelection;
  amount: string;
  onAmountChange: (amount: string) => void;
  /** Live executable average price for market mode (from orderbookQuote.ts), null when unknown. */
  executableAvgPrice: number | null;
  /** Live per-market minimum share quantity from Polymarket's order book. */
  minimumOrderSize?: number | null;
  availableCash: number | null;
  guardrail?: PolymarketOrderGuardrail | null;
  submitting?: boolean;
  submittingLabel?: string;
  disabled?: boolean;
  quickAmounts?: readonly number[];
  /** Plain-language lifecycle copy for resting limit orders. */
  limitOrderNote?: string;
  legacyExpiration?: number | null;
  onClose: () => void;
  /** A setup action can only change access. It never calls onConfirm. */
  access?: {
    setup?: ReactNode;
    confirm?: (quote: Extract<NonNullable<ReturnType<typeof reviewComposerBuy>>, { ok: true }>) => ReactNode;
    label: string;
    message: string;
    onPress?: () => void;
    mode: ComposerMode;
    limitPriceCents: number;
    limitInput?: string;
    edit: (patch: { mode?: ComposerMode; limitPriceCents?: number; limitInput?: string }) => void;
  };
  /** Called with the final order parameters once the user confirms. */
  onConfirm: (params: { mode: ComposerMode; limitPriceCents: number }) => void;
}

const DEFAULT_QUICK_AMOUNTS = [5, 10, 20] as const;

function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '--';
  return `$${value.toFixed(2)}`;
}

function numpadKey(current: string, key: string): string {
  if (key === '.' && current.includes('.')) return current;
  if (current === '0' && key !== '.') return key;
  const dotIdx = current.indexOf('.');
  if (dotIdx !== -1 && current.length - dotIdx > 2) return current;
  if (current.length >= 7) return current;
  return current + key;
}

function numpadDel(current: string): string {
  if (current.length <= 1) return '0';
  return current.slice(0, -1);
}

function formatAmountInput(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const truncated = Math.trunc(value * 100) / 100;
  return truncated.toFixed(2).replace(/\.00$/u, '').replace(/(\.\d)0$/u, '$1');
}

function Body({ scroll, children }: { scroll: boolean; children: ReactNode }) {
  return scroll ? <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll}
    contentContainerStyle={styles.content}>{children}</ScrollView> : <>{children}</>;
}

function decimal(n: number) {
  return String(Number(n.toFixed(6)));
}

function BuyReview({ quote, context }: {
  quote: NonNullable<ReturnType<typeof reviewComposerBuy>>;
  context: BuyContext;
}) {
  if (!quote.ok) return <Text accessibilityLiveRegion="polite" style={styles.feedback}>{quote.message}</Text>;
  const { totalCost, gain, expires } = quote.review;
  const { exposure } = context;
  const limit = quote.mode === 'limit';
  const payout = limit ? quote.review.order.size : quote.review.payout;
  const rows = limit ? [
    ['Buy at or below', cents(quote.review.order.price)], ['Shares', decimal(payout)],
    ['Order amount', decimal(quote.review.principal)], ['Fee allowance', decimal(quote.review.fee)],
    ['Maximum committed', decimal(totalCost)], ['May fill now', decimal(quote.review.immediate) + ' shares'],
    ['Immediate cost estimate', decimal(quote.review.immediateCost)], ['May rest', decimal(quote.review.resting) + ' shares'],
    ['Remaining reservation', decimal(quote.review.reservation)],
    ['Payout if filled and right', decimal(payout)], ['Net gain at limit', decimal(gain)],
  ] : [
    ['Order amount', decimal(quote.review.order.amount)], ['Estimated fees', decimal(quote.review.estimatedFee)],
    ['Estimated total cost', decimal(totalCost)], ['Maximum loss', decimal(quote.review.order.maxSpend)],
    ['Estimated shares', decimal(payout)], ['Average price', cents(quote.review.average)],
    ['Worst price', cents(quote.review.order.price)], ['Minimum fill', decimal(quote.review.protectedShares) + ' shares'],
    ['Gross payout if right', decimal(payout)], ['Net gain if right', decimal(gain)],
    ['Gain at worst price', decimal(quote.review.protectedGain)],
  ];
  return <View style={styles.previewRows}>
    <Text style={styles.pickLine}>{limit ? 'Limit buy   Good till date' : 'Market buy   Fill or kill'}</Text>
    <Text style={styles.feedback}>{limit
      ? 'Estimates in pUSD. A partial fill can leave the rest open. Check Open orders for actual fills and cancellations.'
      : 'Estimated in pUSD. Only a full fill within your cap can execute. Unused cash stays available.'}</Text>
    {rows.map(([label, value]) => <View style={styles.reviewRow} key={label}>
      <Text style={styles.reviewLabel}>{label}</Text><Text style={styles.reviewValue}>{value}</Text>
    </View>)}
    <Text style={styles.feedback}>Quote expires by {new Date(expires).toUTCString()}</Text>
    {!!quote.used.length && <Text style={styles.pickLine}>Asks used</Text>}
    {quote.used.map(({ price, used }, i) => <Text key={i} style={styles.feedback}>
      {decimal(used)} shares at {cents(price)}
    </Text>)}
    {exposure?.conflict && <Text accessibilityLiveRegion="polite" style={styles.errorText}>
      You already hold an opposing pick in this event.
    </Text>}
    {!exposure?.cases ? <Text style={styles.feedback}>Incomplete exposure. Combined returns are unavailable.</Text> :
      exposure.cases.length > 0 && <>
        <Text style={styles.pickLine}>Combined estimates by outcome</Text>
        {exposure.cases.map((item, i) => {
          const additional = item.wins ? payout : 0;
          return <Text key={i} style={styles.feedback}>{item.label}   Payout {decimal(item.payout + additional)}
            {'   '}Net {decimal(item.net + additional - totalCost)}</Text>;
        })}
      </>}
  </View>;
}

export function OrderComposerSheet({
  buy,
  rules,
  visible,
  side,
  pickLabel,
  question,
  currentPrice,
  selectedDepth,
  amount,
  onAmountChange,
  executableAvgPrice,
  minimumOrderSize = null,
  availableCash,
  guardrail = null,
  submitting = false,
  submittingLabel = 'Placing order...',
  disabled = false,
  quickAmounts: quickAmountsOverride,
  legacyExpiration,
  limitOrderNote = 'Rests until it matches. You can cancel it in Open orders.',
  onClose,
  access,
  onConfirm,
}: OrderComposerSheetProps) {
  const { quickAmounts: savedQuickAmounts } = usePolymarketQuickAmounts();
  const quickAmounts = quickAmountsOverride ?? savedQuickAmounts ?? DEFAULT_QUICK_AMOUNTS;
  const [localMode, setMode] = useState<ComposerMode>('market');
  const [editingPrice, editPrice] = useState(access?.mode === 'limit' && !access.limitInput);
  const [reading, showRules] = useState(false);
  const rulesButton = useRef<View>(null);
  const back = () => {
    if (!reading) return onClose();
    showRules(false);
    requestAnimationFrame(() => {
      const handle = findNodeHandle(rulesButton.current);
      if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
    });
  };
  useEffect(() => { if (!visible) showRules(false); }, [visible]);
  const mode = access?.mode ?? localMode;
  const defaultLimitCents = useMemo(
    () => clampLimitPrice((currentPrice ?? 0.5) * 100),
    [currentPrice],
  );
  const [localLimit, setLocalLimit] = useState<number>(defaultLimitCents);
  const limitCents = access?.limitPriceCents ?? localLimit;
  const setLimitCents = (edit: (prev: number) => number) => {
    if (access) access.edit({ limitPriceCents: edit(limitCents) });
    else setLocalLimit(edit);
  };

  useEffect(() => {
    if (visible) setLocalLimit(defaultLimitCents);
  }, [defaultLimitCents, side, visible]);

  const amountNum = parseFloat(amount) || 0;
  const depth = selectedDepth && selectedBook(selectedDepth);
  const preview = buy !== undefined;
  const market = preview && mode === 'market';
  const priceInput = access?.limitInput ?? '';
  const editLimit = preview && mode === 'limit' && editingPrice;
  const expiration = preview ? buy && limitExpiration(buy) : legacyExpiration;
  const [, updateDeadline] = useState(0);
  useEffect(() => {
    if (!visible || mode !== 'limit' || !expiration) return;
    const remaining = gtdTimes(expiration).lastEntry + 1 - Date.now();
    if (remaining <= 0 || remaining > 2_147_483_647) return;
    const timer = setTimeout(() => updateDeadline(n => n + 1), remaining);
    return () => clearTimeout(timer);
  }, [mode, visible, expiration]);
  const unavailableDate = mode === 'limit' && !validGtd(expiration ?? undefined, Date.now());
  const estimate = !preview && selectedDepth ? estimateDepth(selectedDepth, 'BUY', amountNum,
    mode === 'limit' ? limitCents / 100 : undefined) : null;
  const quote = reviewComposerBuy(buy ?? null, selectedDepth, amount, mode, Date.now(), priceInput);
  const signature = quote?.ok ? quote.review.signature : estimate?.signature;
  const identity = selectedDepth && selectedDepth.conditionId + ':' + selectedDepth.assetId;
  const expires = quote?.ok ? quote.review.expires : undefined;
  const inputKey = preview && mode === 'limit' ? amount + ':' + priceInput : amount;
  const [accepted, accept] = useState({
    identity, price: selectedDepth?.expectedPrice, inputKey, signature, expires, interrupted: false,
  });
  // A deeper ask can move the average and worst price with no change at
  // the top. Only a new size or explicit review can acknowledge that change.
  useEffect(() => {
    if (identity === accepted.identity && (inputKey !== accepted.inputKey || !accepted.signature) && signature) {
      accept(old => ({ ...old, inputKey, signature, expires, interrupted: false }));
    } else if (preview && accepted.signature && !signature && !accepted.interrupted) {
      // A disconnected stream or lost eligibility invalidates approval even
      // when the replacement book later reports the same prices.
      accept(old => ({ ...old, interrupted: true }));
    }
  }, [identity, accepted.identity, accepted.inputKey, accepted.signature, accepted.interrupted, inputKey, signature, expires, preview]);
  const changed = !!depth && (identity !== accepted.identity ||
    (mode === 'market' && accepted.price != null && depth.bestAsk !== accepted.price) ||
    ((mode === 'market' || preview) && inputKey === accepted.inputKey && !!accepted.signature &&
      (accepted.interrupted || signature !== accepted.signature || (accepted.expires != null && Date.now() >= accepted.expires))));
  const executionPrice = !selectedDepth ? mode === 'market' ? executableAvgPrice : limitCents / 100
    : changed || !estimate || estimate.message ? null : mode === 'market' ? estimate.executableAverage : limitCents / 100;
  const review = buildComposerReview({ amount: amountNum, executionPrice });
  const minimumGuardrail = getMinimumOrderGuardrail({
    orderSize: review.shares,
    minimumOrderSize,
    executionPrice,
  });
  const effectiveGuardrail = guardrail?.blocking
    ? guardrail
    : minimumGuardrail ?? guardrail;
  const outcomeLabel = pickLabel ?? (side === 'yes' ? 'YES' : 'NO');
  const isYes = side === 'yes';

  const hasCashLimit = availableCash !== null && Number.isFinite(availableCash);
  const exceedsCash = hasCashLimit && amountNum > (availableCash ?? 0) + 0.000001;
  const inputDisabled = submitting || (disabled && !(selectedDepth && guardrail?.blocking));
  const confirmDisabled = access ? !access.onPress || inputDisabled : preview ||
    inputDisabled || disabled || !!selectedDepth || unavailableDate ||
    amountNum <= 0 ||
    exceedsCash ||
    effectiveGuardrail?.blocking === true ||
    review.shares === null;

  const confirmText = access ? access.label : submitting
    ? submittingLabel
    : effectiveGuardrail?.blocking
      ? effectiveGuardrail.title
      : exceedsCash
        ? 'Not enough cash'
        : `Buy ${outcomeLabel} · ${formatUsd(review.youPay ?? 0)}`;

  function adjustLimit(deltaCents: number) {
    setLimitCents((prev) => clampLimitPrice(prev + deltaCents));
  }

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={back}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} accessibilityLabel={reading ? 'Close rules' : 'Close order sheet'} onPress={back} />
        <View style={[styles.sheet, selectedDepth && styles.preview, reading && styles.rulesSheet]}>
          <View style={styles.grabber} accessibilityElementsHidden />


          {reading && rules ? <>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to ticket" style={styles.rulesAction} onPress={back}>
              <Text style={styles.rulesText}>Back to ticket</Text>
            </Pressable>
            <ScrollView>{rules}</ScrollView>
          </> : <>

          <Body scroll={!!selectedDepth}>
          {/* Outcome header */}
          {buy?.event && buy.event !== buy.question && <Text style={styles.feedback}>{buy.event}</Text>}
          <View style={styles.header}>
            {!preview && <View style={[styles.sideDot, isYes ? styles.dotYes : styles.dotNo]} />}
            <View style={styles.headerCopy}>
              <Text style={styles.pickLine} numberOfLines={preview ? undefined : 1}>
                {preview ? outcomeLabel : 'Your pick · ' + outcomeLabel}
              </Text>
              {question ? (
                <Text style={styles.questionLine} numberOfLines={preview ? undefined : 2}>{buy?.question ?? question}</Text>
              ) : null}
            </View>
            {rules && <Pressable accessibilityRole="button" accessibilityLabel="Market rules" ref={rulesButton}
              style={styles.rulesAction} onPress={() => showRules(true)}>
              <Text style={styles.rulesText}>Rules</Text>
            </Pressable>}
            <Text style={styles.currentPrice}>
              {preview && 'Ask '}
              {depth ? !depth.issue && depth.bestAsk != null ? cents(depth.bestAsk) : '—'
                : currentPrice !== null ? cents(currentPrice) : '--'}
            </Text>
          </View>

          {buy?.cutoff != null && <Text style={styles.feedback}>Trading ends {new Date(buy.cutoff).toUTCString()}</Text>}
          {preview && minimumOrderSize != null && <Text style={styles.feedback}>Minimum {minimumOrderSize} shares</Text>}
          {/* Market / Limit tabs */}
          <View style={styles.modeTabs} accessibilityRole="tablist">
            {(['market', 'limit'] as const).map((m) => (
              <Pressable
                key={m}
                accessibilityRole="tab"
                accessibilityLabel={m === 'market' ? 'Market' : 'Limit'}
                accessibilityState={{ selected: mode === m }}
                style={[styles.modeTab, mode === m && styles.modeTabActive]}
                disabled={inputDisabled}
                onPress={() => {
                  editPrice(m === 'limit');
                  if (access) access.edit({ mode: m });
                  else setMode(m);
                }}>
                <Text style={[styles.modeTabText, mode === m && styles.modeTabTextActive]}>
                  {m === 'market' ? 'Market' : 'Limit'}
                </Text>
              </Pressable>
            ))}
          </View>

          {mode === 'limit' && (!!buy || !preview) && <Text style={styles.feedback} accessibilityLiveRegion="polite">
            {expiration ? expiryText(expiration) : 'No verified deadline available.'}
            {unavailableDate && '\nLimit orders need a stated expiry at least 3 minutes away.'}
          </Text>}
          {mode === 'limit' && preview ? <>
            <View style={styles.modeTabs}>
              <Pressable accessibilityRole="button" accessibilityLabel="Edit spend cap"
                accessibilityState={{ selected: !editLimit }} style={[styles.modeTab, !editLimit && styles.modeTabActive]}
                onPress={() => editPrice(false)}>
                <Text style={[styles.modeTabText, !editLimit && styles.modeTabTextActive]}>Spend {amount} pUSD</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Edit limit price"
                accessibilityState={{ selected: editLimit }} style={[styles.modeTab, editLimit && styles.modeTabActive]}
                onPress={() => editPrice(true)}>
                <Text style={[styles.modeTabText, editLimit && styles.modeTabTextActive]}>Limit {priceInput || '—'}¢</Text>
              </Pressable>
            </View>
            {selectedDepth?.book?.tickSize && <Text style={styles.feedback}>Price step {cents(selectedDepth.book.tickSize)}</Text>}
          </> : mode === 'limit' ? (
            <View style={styles.limitRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Lower limit price by one cent"
                disabled={inputDisabled}
                style={[styles.stepBtn, inputDisabled && styles.disabled]}
                onPress={() => adjustLimit(-1)}>
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text
                style={styles.limitValue}
                accessible
                accessibilityRole="text"
                accessibilityLabel={`Limit price ${limitCents} cents`}>
                {limitCents}¢
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Raise limit price by one cent"
                disabled={inputDisabled}
                style={[styles.stepBtn, inputDisabled && styles.disabled]}
                onPress={() => adjustLimit(1)}>
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          ) : null}

          {/* pUSD amount display */}
          {market && <Text style={styles.feedback}>Spend cap including fees</Text>}
          {editLimit ? <AmountInput key="price" value={priceInput} precision={2} unit="¢" showKeypad
            accessibilityLabel="Limit price in cents" disabled={inputDisabled}
            onChangeText={value => access?.edit({ limitInput: value, limitPriceCents: Number(value) })} /> :
          preview ? <AmountInput key="spend" value={amount === '0' ? '' : amount} precision={2} unit="pUSD" showKeypad
            availableText={availableCash == null ? 'Available cash unavailable' : 'Available ' + decimal(availableCash) + ' pUSD'}
            accessibilityLabel="Spend cap including fees in pUSD" disabled={inputDisabled}
            onChangeText={value => onAmountChange(value || '0')} /> :
          <View style={styles.amountDisplay} accessible accessibilityRole="text" accessibilityLabel={`Amount ${amount} pUSD`}>
            <Text style={styles.currencyLabel}>pUSD</Text>
            <Text style={styles.amountValue}>{amount}</Text>
          </View>}

          {/* Quick amounts */}
          {!editLimit && <View style={styles.quickRow}>
            {quickAmounts.map((q) => (
              <Pressable
                key={q}
                accessibilityRole="button"
                accessibilityLabel={`Set amount to ${q} dollars`}
                disabled={inputDisabled || (preview && availableCash != null && q > availableCash)}
                style={[styles.quickBtn, (inputDisabled || (preview && availableCash != null && q > availableCash)) && styles.disabled]}
                onPress={() => onAmountChange(preview ? maxCash(q) : formatAmountInput(q))}>
                <Text style={styles.quickBtnText}>${q}</Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Set amount to maximum available cash"
              disabled={inputDisabled || (preview && !hasCashLimit)}
              style={[styles.quickBtn, (inputDisabled || (preview && !hasCashLimit)) && styles.disabled]}
              onPress={() => onAmountChange(preview ? maxCash(availableCash) : formatAmountInput(availableCash ?? 0))}>
              <Text style={styles.quickBtnText}>Max</Text>
            </Pressable>
          </View>}

          {/* Numpad */}
          {!preview && <View style={styles.grid}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'].map((key) => (
              <Pressable
                key={key}
                accessibilityRole="keyboardkey"
                accessibilityLabel={key === 'del' ? 'Delete digit' : key === '.' ? 'Decimal point' : `Digit ${key}`}
                disabled={inputDisabled}
                style={[styles.key, inputDisabled && styles.disabled]}
                onPress={() => {
                  if (key === 'del') onAmountChange(numpadDel(amount));
                  else onAmountChange(numpadKey(amount, key));
                }}>
                <Text style={[styles.keyText, key === 'del' && styles.keyTextDel]}>
                  {key === 'del' ? '\u232B' : key}
                </Text>
              </Pressable>
            ))}
          </View>}

          {depth && (depth.issue ? <Text accessibilityLiveRegion="polite" style={styles.feedback}>
            {depthMessages[depth.issue]}
          </Text> : preview && quote && !quote.ok ? <Text accessibilityLiveRegion="polite" style={styles.feedback}>
            {quote.message}
          </Text> : preview && !quote ? null : changed ? <Pressable accessibilityRole="button" style={styles.recheck}
            disabled={identity !== accepted.identity || (mode === 'market' && depth.bestAsk == null)}
            accessibilityLabel={preview ? 'Review updated quote' : undefined}
            onPress={() => accept({ identity, price: depth.bestAsk, inputKey, signature, expires, interrupted: false })}>
            <Text accessibilityLiveRegion="polite" style={styles.feedback}>
              {mode === 'market' && depth.bestAsk == null ? 'No asks available.' : preview ? 'Review updated quote' : 'Prices changed. Review updated depth'}
            </Text>
          </Pressable> : amountNum > 0 && estimate ? <ExecutionPreview estimate={estimate} buying compact /> : null)}
          {/* Review block — copy-frozen per conventions */}
          {preview ? buy && quote?.ok && !changed && <BuyReview quote={quote} context={buy} /> :
          <View style={styles.reviewCard}>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>You pay</Text>
              <Text style={styles.reviewValue}>{review.youPay !== null ? formatUsd(review.youPay) : '--'}</Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Average price</Text>
              <Text style={styles.reviewValue}>
                {selectedDepth && executionPrice != null ? cents(executionPrice)
                  : review.averagePriceCents !== null ? `${review.averagePriceCents}¢` : '--'}
              </Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>If you&apos;re right</Text>
              <Text style={[styles.reviewValue, styles.positiveText]}>
                {review.payoutIfRight !== null ? formatUsd(review.payoutIfRight) : '--'}
              </Text>
            </View>
            <View style={styles.reviewRow}>
              <Text style={styles.reviewLabel}>Maximum loss</Text>
              <Text style={styles.reviewValue}>
                {review.maximumLoss !== null ? formatUsd(review.maximumLoss) : '--'}
              </Text>
            </View>
            <Text style={styles.explainer}>Each share pays $1.00 if you&apos;re right.</Text>
          </View>}

          {/* Feedback line */}
          {access ? (
            <Text accessibilityLiveRegion="polite" style={styles.feedback}>{access.message}</Text>
          ) : (effectiveGuardrail || exceedsCash) && (
            <Text style={[styles.feedback, (exceedsCash || effectiveGuardrail?.blocking) && styles.errorText]}>
              {effectiveGuardrail?.message ?? `Not enough cash. ${truncateUsd(availableCash)} available.`}
            </Text>
          )}

          {access?.setup}
          </Body>
          {/* Actions */}
          <View style={styles.actionsRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel order"
              style={[styles.cancelBtn, inputDisabled && styles.disabled]}
              disabled={inputDisabled}
              onPress={onClose}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            {access?.setup ? null : access?.confirm && quote?.ok && !changed && visible && !inputDisabled ?
              <View style={{ flex: 2 }}>{access.confirm(quote)}</View> :
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={confirmText}
              accessibilityState={{ disabled: confirmDisabled, busy: submitting }}
              style={[
                styles.confirmBtn,
                isYes ? styles.confirmYes : styles.confirmNo,
                confirmDisabled && styles.disabled,
              ]}
              disabled={confirmDisabled}
              onPress={() => {
                if (confirmDisabled) return;
                if (access) access.onPress?.();
                else onConfirm({ mode, limitPriceCents: limitCents });
              }}>
              <Text style={styles.confirmText}>{confirmText}</Text>
            </Pressable>}
          </View>

          {!preview && mode === 'limit' ? (
            <Text style={styles.limitNote}>{limitOrderNote}</Text>
          ) : null}
          </>}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  rulesSheet: { maxHeight: '86%' },
  rulesAction: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  rulesText: { color: semantic.text.accentDim, fontSize: tokens.fontSize.md, fontWeight: '600' },
  scroll: { flexShrink: 1 },
  content: { gap: 8 },
  recheck: { minHeight: 44, justifyContent: 'center' },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,31,44,.72)',
    justifyContent: 'flex-end',
  },
  backdropTouch: {
    ...StyleSheet.absoluteFillObject,
  },
  preview: { maxHeight: '96%' },
  sheet: {
    backgroundColor: tokens.colors.ground,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 14,
    gap: 8,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 999,
    backgroundColor: semantic.text.faint,
    opacity: 0.6,
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sideDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  dotYes: { backgroundColor: semantic.sentiment.positive },
  dotNo: { backgroundColor: semantic.sentiment.negative },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  pickLine: {
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '800',
    color: semantic.text.primary,
  },
  questionLine: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: semantic.text.dim,
  },
  currentPrice: {
    fontFamily: 'monospace',
    fontSize: 16,
    fontWeight: '700',
    color: semantic.text.primary,
  },
  modeTabs: {
    flexDirection: 'row',
    backgroundColor: tokens.colors.lift,
    borderRadius: 12,
    padding: 3,
    height: 38,
  },
  modeTab: {
    flex: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTabActive: {
    backgroundColor: tokens.colors.surface,
  },
  modeTabText: {
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    color: semantic.text.dim,
  },
  modeTabTextActive: {
    color: semantic.text.primary,
  },
  limitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    paddingVertical: 2,
  },
  stepBtn: {
    width: 44,
    height: 36,
    borderRadius: 10,
    backgroundColor: tokens.colors.lift,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontFamily: 'monospace',
    fontSize: 20,
    fontWeight: '700',
    color: semantic.text.primary,
  },
  limitValue: {
    fontFamily: 'monospace',
    fontSize: 22,
    fontWeight: '700',
    color: semantic.text.primary,
    minWidth: 64,
    textAlign: 'center',
  },
  amountDisplay: {
    alignItems: 'center',
    paddingVertical: 2,
  },
  currencyLabel: {
    fontFamily: 'monospace',
    fontSize: 9,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: semantic.text.faint,
  },
  amountValue: {
    fontFamily: 'monospace',
    fontSize: 34,
    fontWeight: '700',
    color: semantic.text.primary,
    letterSpacing: -1,
  },
  quickRow: {
    flexDirection: 'row',
    gap: 6,
  },
  quickBtn: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    backgroundColor: tokens.colors.lift,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickBtnText: {
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    color: semantic.text.dim,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  key: {
    width: '31.5%',
    height: 44,
    borderRadius: 12,
    backgroundColor: tokens.colors.lift,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyText: {
    fontFamily: 'monospace',
    fontSize: 19,
    fontWeight: '600',
    color: semantic.text.primary,
  },
  keyTextDel: {
    fontSize: 15,
    color: semantic.text.dim,
  },
  previewRows: { gap: 8, paddingVertical: 8 },
  reviewCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: semantic.border.muted,
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 4,
    backgroundColor: tokens.colors.surface,
  },
  reviewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  reviewLabel: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: semantic.text.dim,
  },
  reviewValue: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
    color: semantic.text.primary,
  },
  positiveText: {
    color: semantic.sentiment.positive,
  },
  explainer: {
    fontFamily: 'monospace',
    fontSize: 9,
    color: semantic.text.faint,
    marginTop: 2,
  },
  feedback: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: semantic.text.dim,
  },
  errorText: {
    color: tokens.colors.vermillion,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  cancelBtn: {
    width: 96,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: semantic.border.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '700',
    color: semantic.text.dim,
  },
  confirmBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmYes: { backgroundColor: semantic.sentiment.positive },
  confirmNo: { backgroundColor: semantic.sentiment.negative },
  confirmText: {
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '800',
    color: '#fff',
  },
  disabled: {
    opacity: 0.45,
  },
  limitNote: {
    fontFamily: 'monospace',
    fontSize: 9,
    color: semantic.text.faint,
    textAlign: 'center',
  },
});
