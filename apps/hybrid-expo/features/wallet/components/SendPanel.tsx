import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { AmountInput, type AmountInputHandle } from '@/components/ui/AmountInput';
import StretchSlider from '@/components/ui/StretchSlider';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { USDC } from '@/features/swap/useSwapController';
import { useWalletSummary } from '@/features/wallet/useWalletSummary';
import {
  SEND_CHIPS,
  SEND_SECOND_REFETCH_MS,
  SEND_USDC_DECIMALS,
  chipAmountText,
  pickSendBalance,
  sanitizeAmountText,
  sendBalanceAfter,
  sendInputsLocked,
  sendAmountAtomic,
  sendAmountLabel,
  sendEquivalent,
  sendOffReason,
  sendShare,
  spotUsdcAtomic,
} from '@/features/wallet/send-panel.state';
import { sendAddressError, trimSendAddress } from '@/features/wallet/send-address';
import { useSendTransfer } from '@/features/wallet/useSendTransfer';
import { SendSlider } from '@/features/wallet/components/SendSlider';
import { SendStrip } from '@/features/wallet/components/SendStrip';
import { WalletAmountForm } from './WalletAmountForm';

interface SentBalance {
  staleAtomics: string[];
  localAtomic: string;
  summaryAtSend: WalletSummary | null;
}

type Entry = 'amount' | 'recipient' | null;
interface SendPanelProps {
  solanaAddress: string | null;
  evmAddress: string | null;
  onBusyChange?: (busy: boolean) => void;
  active?: boolean;
  hidden?: boolean;
  amountFieldRef?: RefObject<TextInput | null>;
  onEntryChange?: (entry: Entry) => void;
}

// Each owner gets fresh inputs, timers, callbacks and receipt state.
export function SendPanel(props: SendPanelProps) {
  return <WalletSendPanel key={props.solanaAddress} {...props} />;
}

function WalletSendPanel({
  solanaAddress,
  evmAddress,
  onBusyChange,
  hidden = false,
  active = true,
  amountFieldRef,
  onEntryChange,
}: SendPanelProps) {
  const { summary, loading, error, retry } = useWalletSummary(solanaAddress, evmAddress);
  const [sent, setSent] = useState<SentBalance | null>(null);
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState(false);
  const [address, setAddress] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [pasting, setPasting] = useState(false);
  const [entry, setEntry] = useState<Entry>(null);
  const [revision, setRevision] = useState(0);
  const [drag, setDrag] = useState<{ percent: number | null } | null>(null);
  const [choice, setChoice] = useState<{ balance: string; percent: number } | null>(null);
  const [showElapsed, setShowElapsed] = useState(false);
  const editor = useRef<AmountInputHandle>(null);
  const recipient = useRef<TextInput>(null);
  const pasteRequest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);
  const lockedRef = useRef(false);
  const liveIntent = useRef<string | null>(null);
  const { height, width, fontScale } = useWindowDimensions();

  // A retained figure is useful on a receipt. Never authorize from a failed or
  // in-flight read, or from the cached balance preceding this panel's debit.
  const spot =
    solanaAddress && summary?.solana === solanaAddress && !loading && error === null
      ? spotUsdcAtomic(summary)
      : null;
  const balance = sent
    ? pickSendBalance({ ...sent, latestAtomic: summary === sent.summaryAtSend ? null : spot })
    : spot;
  const available =
    sent && (summary === sent.summaryAtSend || (spot !== null && sent.staleAtomics.includes(spot)))
      ? null
      : spot;
  const amountAtomic = sendAmountAtomic(amount);
  const addressError = sendAddressError(address);
  const toAddress = address && !addressError ? address : null;
  const invalid = !!(addressError || pasteError);
  const reason = sendOffReason({
    hasWallet: !!solanaAddress,
    hasAddress: !!toAddress,
    amountAtomic,
    amountError,
    balanceAtomic: available,
    loading,
    pasting,
    sizing: drag !== null,
    invalid,
  });
  const transfer = useSendTransfer({
    fromAddress: solanaAddress,
    toAddress,
    amountAtomic,
    balanceAtomic: available,
    ready: active && !reason,
    onConfirmed: (wasRecovered) => {
      if (!mounted.current) return;
      setShowElapsed(!wasRecovered && transfer.stage !== 'checking');
      if (!wasRecovered && balance !== null && amountAtomic !== null) {
        setSent({
          staleAtomics: [...(sent?.staleAtomics ?? []), balance],
          localAtomic: sendBalanceAfter(balance, amountAtomic),
          summaryAtSend: summary,
        });
      }
      retry();
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        retry();
      }, SEND_SECOND_REFETCH_MS);
    },
  });
  const { stage } = transfer;
  const locked = sendInputsLocked(stage);
  const offReason = reason ?? (!transfer.canSign || !active ? 'signer' : null);
  const editable = active && !locked;
  const canSize = editable && !!available && available !== '0';
  const eligible = editable && !offReason && stage !== 'done';
  const intent = JSON.stringify([
    revision,
    solanaAddress,
    evmAddress,
    USDC.address,
    amount,
    address,
    available,
    stage,
    transfer.rentLamports,
  ]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
      onEntryChange?.(null);
    };
  }, [onEntryChange]);
  useLayoutEffect(() => {
    lockedRef.current = !editable;
    liveIntent.current = eligible ? intent : null;
    if (!editable) {
      pasteRequest.current++;
      setPasting(false);
      setEntry(null);
      editor.current?.dismiss();
      recipient.current?.blur();
    }
    return () => {
      liveIntent.current = null;
    };
  }, [editable, eligible, intent]);
  useLayoutEffect(() => {
    onBusyChange?.(locked);
    return () => onBusyChange?.(false);
  }, [locked, onBusyChange]);
  useLayoutEffect(() => onEntryChange?.(entry), [entry, onEntryChange]);
  useEffect(() => {
    if (entry !== 'recipient') return;
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      recipient.current?.blur();
      setEntry((current) => (current === 'recipient' ? null : current));
    });
    return () => hide.remove();
  }, [entry]);

  // A delayed paste cannot overwrite a later manual edit, lock or owner.
  const handleAddress = (text: string) => {
    if (lockedRef.current) return;
    pasteRequest.current++;
    setPasting(false);
    setPasteError('');
    const next = trimSendAddress(text);
    if (next !== address) {
      liveIntent.current = null;
      setAddress(next);
      transfer.reset();
    }
  };
  async function paste() {
    if (lockedRef.current) return;
    liveIntent.current = null;
    setRevision((v) => v + 1);
    const id = ++pasteRequest.current;
    setPasting(true);
    const text = await Clipboard.getStringAsync().catch(() => null);
    if (id !== pasteRequest.current || lockedRef.current || !mounted.current) return;
    if (!text?.trim()) {
      setPasting(false);
      setPasteError(text === null ? 'Clipboard unavailable. Type an address.' : 'Clipboard is empty.');
      return;
    }
    handleAddress(text);
  }
  function rejectDraft() {
    if (lockedRef.current) return;
    liveIntent.current = null;
    setAmountError(true);
  }
  function edit(next: string) {
    if (lockedRef.current || sizing.current?.active) return;
    setChoice(null);
    setAmountError(false);
    if (amount === next) return;
    liveIntent.current = null;
    setAmount(next);
    transfer.reset();
  }
  // The controller and saved-send lookup always use the committed amount.
  // A drag is only a preview, including when a prior receipt is on screen.
  // Each privacy or balance transition retires the old slider, even if the
  // original values return before the native gesture finishes.
  const scope = useMemo(() => ({ hidden, available, canSize }), [hidden, available, canSize]);
  const sizing = useRef<{ scope: typeof scope; active: boolean } | null>(null);
  useLayoutEffect(() => {
    sizing.current = { scope, active: false };
    setDrag(null);
    setChoice(null);
    return () => {
      sizing.current = null;
    };
  }, [scope]);
  const preview = drag && canSize ? drag.percent : null;
  const displayAmount = preview !== null && available ? chipAmountText(available, preview) : amount;
  const displayStage = drag && !locked ? 'idle' : stage;
  // Only a deliberately selected percentage is public to the user in private mode.
  const requested = preview ?? (choice && choice.balance === available ? choice.percent : null);
  const share = sendShare(amountAtomic, available, hidden ? requested : preview);
  const project =
    !amountError &&
    !!amountAtomic &&
    available !== null &&
    BigInt(amountAtomic) <= BigInt(available) &&
    drag === null &&
    stage !== 'done';
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    setSettled(null);
    if (!project) return;
    const delay = setTimeout(() => setSettled(intent), 360);
    return () => clearTimeout(delay);
  }, [project, intent]);
  const projected = project && settled === intent ? sendBalanceAfter(available, amountAtomic) : null;
  const shown = balance !== null ? sendAmountLabel(balance) : null;
  const description = hidden
    ? '••••'
    : shown === null
      ? loading
        ? 'Loading…'
        : 'Unavailable'
      : available === null
        ? shown + ' last known'
        : projected !== null
          ? shown + ' → ' + sendAmountLabel(projected)
          : shown + ' available';
  const detail = hidden
    ? 'Solana only'
    : reason === 'over-balance' && amountAtomic && available
      ? sendAmountLabel(sendBalanceAfter(amountAtomic, available)) + ' USDC short'
      : reason === 'no-amount' && shown !== null && available !== null
        ? shown + ' USDC available'
        : 'Solana only';
  const amountLabel = amountAtomic ? sendAmountLabel(amountAtomic) : '';
  const small = height <= 760 || width <= 355;
  const size = displayAmount.length > 9 ? 18 : displayAmount.length > 6 || small ? 23 : 28;
  const large = fontScale > 1.3;
  const failure = !!solanaAddress && !loading && available === null;
  return (
    <WalletAmountForm
      first={
        <>
          <View style={styles.field}>
            <Text style={styles.label}>Send</Text>
            <AmountInput
              ref={editor}
              inputRef={amountFieldRef}
              value={displayAmount}
              customKeypad
              inlineSize={size}
              onInvalidDraft={rejectDraft}
              onChangeText={(value) => {
                if (!/^\d*(?:\.\d{0,6})?$/.test(value) || (/[1-9]/.test(value) && !sendAmountAtomic(value)))
                  return rejectDraft();
                edit(sanitizeAmountText(value));
              }}
              precision={SEND_USDC_DECIMALS}
              disabled={!editable}
              accessibilityLabel="Amount to send in USDC"
              onFocus={() => setEntry('amount')}
              onBlur={() => setEntry((current) => (current === 'amount' ? null : current))}
              onDismiss={() => setEntry((current) => (current === 'amount' ? null : current))}
            />
            <Text style={styles.label}>
              {sendEquivalent(available === null ? null : summary, sendAmountAtomic(displayAmount))}
            </Text>
          </View>
          <View style={[styles.asset, { maxWidth: large ? '57%' : '48%' }]}>
            <View style={styles.pill}>
              <SwapTokenAvatar token={USDC} size={small ? 24 : 28} />
              <Text style={styles.symbol}>USDC</Text>
            </View>
            <Text style={[styles.label, styles.balance, projected !== null && !hidden && styles.projected]}>
              {description}
            </Text>
          </View>
        </>
      }
      second={
        <>
          <View style={styles.field}>
            <Text style={styles.label}>To</Text>
            <TextInput
              ref={recipient}
              value={address}
              multiline
              editable={editable}
              accessibilityLabel="Recipient Solana address"
              style={styles.address}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Paste a Solana address"
              placeholderTextColor={color.dim}
              onChangeText={handleAddress}
              onFocus={() => setEntry('recipient')}
              onBlur={() => setEntry((current) => (current === 'recipient' ? null : current))}
            />
            {invalid && (
              <Text style={styles.error} accessibilityRole="alert">
                {pasteError || addressError}
              </Text>
            )}
          </View>
          <Pressable
            accessibilityLabel="Paste address from clipboard"
            accessibilityRole="button"
            disabled={!editable}
            onPress={paste}
            style={({ pressed }) => [styles.paste, pressed && styles.pressed]}
          >
            <Text style={styles.link}>Paste</Text>
          </Pressable>
        </>
      }
      sizing={
        <StretchSlider
          key={hidden ? 'private' : 'public'}
          integrated
          min={0}
          max={100}
          step={1}
          maskValue={hidden && requested === null}
          value={hidden ? (requested ?? 0) : share.value}
          disabled={!canSize}
          formatLabel={() => share.label}
          shortcuts={SEND_CHIPS.map(({ label, percent }) => ({ label, value: percent }))}
          onStart={() => {
            if (!canSize || sizing.current?.scope !== scope) return;
            liveIntent.current = null;
            setRevision((v) => v + 1);
            sizing.current.active = true;
            setDrag({ percent: null });
          }}
          onChange={(value) => {
            if (sizing.current?.scope !== scope || !sizing.current.active || !available) return;
            setDrag({ percent: value });
          }}
          onCancel={() => {
            if (sizing.current?.scope !== scope) return;
            sizing.current.active = false;
            setDrag(null);
          }}
          onEnd={(value) => {
            if (sizing.current?.scope !== scope || !sizing.current.active || !available) return;
            sizing.current.active = false;
            setChoice(hidden ? { balance: available, percent: value } : null);
            setAmountError(false);
            setDrag(null);
            const next = chipAmountText(available, value);
            setAmount(next);
            if (next !== amount) transfer.reset();
          }}
        />
      }
      facts={
        <>
          {failure && (
            <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}>
              <Text style={styles.link}>Balance unavailable · Retry</Text>
            </Pressable>
          )}
          <SendStrip
            stage={displayStage}
            amountLabel={amountLabel}
            address={address}
            rentLamports={drag && !locked ? null : transfer.rentLamports}
          />
        </>
      }
      onKey={(key) => editor.current?.pressKey(key)}
      editing={entry === 'amount' && editable}
      primary={(minHeight) => (
        <SendSlider
          minHeight={minHeight}
          intentKey={intent}
          input={{
            stage: displayStage,
            offReason,
            amount: amountLabel,
            address,
            detail,
            tookSeconds: showElapsed ? transfer.tookSeconds : undefined,
          }}
          onEnter={() => editor.current?.focus()}
          onCheck={transfer.check}
          onConfirm={() => {
            if (!mounted.current || liveIntent.current !== intent || lockedRef.current) return;
            liveIntent.current = null;
            pasteRequest.current++;
            void transfer.send();
          }}
        />
      )}
    />
  );
}
const styles = StyleSheet.create({
  field: { flex: 1, minWidth: 0, gap: 2 },
  label: { color: color.dim, fontSize: 12, lineHeight: 16 },
  asset: { alignItems: 'flex-end', gap: 4 },
  balance: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  projected: { fontWeight: '600', color: color.text },
  pill: {
    backgroundColor: '#063343',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#185A70',
    paddingLeft: 6,
    paddingRight: 12,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  symbol: { fontSize: 15, fontWeight: '700', color: color.text, flexShrink: 1 },
  address: { fontSize: 15, fontWeight: '500', color: color.text, padding: 0, minHeight: 30 },
  error: { fontSize: 12, color: color.error },
  paste: {
    backgroundColor: '#0A4A60',
    borderRadius: 22,
    paddingHorizontal: 10,
    minHeight: 38,
    justifyContent: 'center',
  },
  link: { color: color.gold, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  pressed: { opacity: 0.7 },
  retry: { paddingVertical: 10 },
});
