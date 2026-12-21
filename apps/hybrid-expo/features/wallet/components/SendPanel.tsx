/**
 * SendPanel — the Wallet's Send mode body (issue #822, design wallet.html
 * frames "Send" and "Send · empty"; the dark panel and card look in #1121).
 *
 * One dark panel, like Swap and Move: the amount card (YOU SEND, the USDC pill,
 * Bal · Max in the header), a down arrow, the address card (To, Paste, the
 * valid-address line), the 25 / 50 / 75 / Max chips, the strip and the slider.
 * Launch scope is Solana USDC only. The address is trimmed and format-checked
 * as it is typed or pasted (#823, #1120). The slider (#825, ./SendSlider) runs
 * the #824 transfer on a swipe. The strip (./SendStrip) shows the send's
 * progress and receipt. Pure rules: ../send-panel.state.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { tokens } from '@/theme';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { USDC } from '@/features/swap/useSwapController';
import { useWalletSummary } from '@/features/wallet/useWalletSummary';
import {
  SEND_CHIPS,
  SEND_SECOND_REFETCH_MS,
  SEND_USDC_DECIMALS,
  balanceText,
  chipAmountText,
  pickSendBalance,
  sanitizeAmountText,
  sendBalanceAfter,
  sendInputsLocked,
  sendAmountAtomic,
  sendAmountLabel,
  sendOffReason,
  spotUsdcAtomic,
  type SendChipPercent,
} from '@/features/wallet/send-panel.state';
import { sendAddressError, trimSendAddress } from '@/features/wallet/send-address';
import { useSendTransfer } from '@/features/wallet/useSendTransfer';
import { SendSlider } from '@/features/wallet/components/SendSlider';
import { SendStrip } from '@/features/wallet/components/SendStrip';
import { AmountInput } from '@/components/ui/AmountInput';
import StretchSlider from '@/components/ui/StretchSlider';
import RollingNumber from '@/components/ui/RollingNumber';

/** The balance the panel holds after a confirmed send (#1132). Only in this panel's state. */
interface SentBalance {
  forAddress: string | null;
  /** Balances shown before confirmed sends (the newest last): the server may still answer with these. */
  staleAtomics: string[];
  /** The balance after the send, shown at once. */
  localAtomic: string;
  /** The summary held at the send: the same object again is not a new answer. */
  summaryAtSend: WalletSummary | null;
}

interface SendPanelProps {
  solanaAddress: string | null;
  /** The Polymarket deposit wallet (#1137): Send loads the same address pair
   *  the Wallet's other surfaces load, so the one shared record serves it. */
  evmAddress: string | null;
  /** Tells the Wallet a send is pending or being checked, so the mode switch locks (#1122). */
  onBusyChange?: (busy: boolean) => void;
}

// A new wallet gets fresh fields, status and callbacks, even when a previous
// account's pending promise resolves after the switch.
export function SendPanel(props: SendPanelProps) {
  return <WalletSendPanel key={props.solanaAddress} {...props} />;
}

function WalletSendPanel({ solanaAddress, evmAddress, onBusyChange }: SendPanelProps) {
  const { summary, loading, error, retry } = useWalletSummary(solanaAddress, evmAddress);
  // Issue #1132: after a confirmed send, Send shows the balance before the send
  // minus the amount, at once. The server's refetched summary only replaces it
  // when its balance differs from the balance before the send.
  const [sent, setSent] = useState<SentBalance | null>(null);
  const activeSent = sent !== null && sent.forAddress === solanaAddress ? sent : null;
  const refetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  let balanceAtomic: string | null;
  if (activeSent === null) {
    balanceAtomic = error === null ? spotUsdcAtomic(summary) : null;
  } else {
    balanceAtomic = pickSendBalance({
      localAtomic: activeSent.localAtomic,
      staleAtomics: activeSent.staleAtomics,
      latestAtomic: summary === activeSent.summaryAtSend ? null : spotUsdcAtomic(summary),
    });
  }
  const [amount, setAmount] = useState('');
  const [keypadVisible, setKeypadVisible] = useState(false);
  const [address, setAddress] = useState('');
  const pasteRequest = useRef(0);
  const [pasteError, setPasteError] = useState('');
  const lockedRef = useRef(false);
  // Issue #823: derived from the field, so typing and pasting recheck on every
  // change — empty shows nothing, a fix clears the line.
  const addressError = sendAddressError(address);

  // Issue #825: the slider is on for a valid address and an amount the wallet
  // holds. Cards keep their values and lock while a send is pending.
  const amountAtomic = sendAmountAtomic(amount);
  const toAddress = address !== '' && !addressError ? address : null;
  const ready =
    !pasteError &&
    toAddress !== null &&
    amountAtomic !== null &&
    balanceAtomic !== null &&
    BigInt(amountAtomic) <= BigInt(balanceAtomic);
  const transfer = useSendTransfer({
    fromAddress: solanaAddress,
    toAddress,
    amountAtomic,
    balanceAtomic,
    ready,
    onConfirmed: (recovered) => {
      // Issue #1132: a confirmed send only. The balance before the send minus the amount.
      if (!recovered && balanceAtomic !== null && amountAtomic !== null) {
        setSent({
          forAddress: solanaAddress,
          staleAtomics: [...(activeSent?.staleAtomics ?? []), balanceAtomic],
          localAtomic: sendBalanceAfter(balanceAtomic, amountAtomic),
          summaryAtSend: summary,
        });
      }
      retry();
      // The server cache is 15 seconds, so a second refetch after 16 brings the real balance (#1132).
      if (refetchTimerRef.current !== null) clearTimeout(refetchTimerRef.current);
      refetchTimerRef.current = setTimeout(() => {
        refetchTimerRef.current = null;
        retry();
      }, SEND_SECOND_REFETCH_MS);
    },
  });
  // The second refetch ends with the panel or with the address (#1132).
  useEffect(() => {
    return () => {
      if (refetchTimerRef.current !== null) clearTimeout(refetchTimerRef.current);
      refetchTimerRef.current = null;
    };
  }, [solanaAddress]);
  const locked = sendInputsLocked(transfer.stage);
  const resetTransfer = transfer.reset;
  lockedRef.current = locked;
  const busy = transfer.stage === 'pending' || transfer.stage === 'checking';
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const offReason = sendOffReason({
    hasWallet: solanaAddress !== null,
    hasAddress: toAddress !== null,
    amountAtomic,
    balanceAtomic,
    loading,
  });

  // A user edit ends a receipt (#1120): the transfer stage goes back to idle.
  const handleChip = useCallback(
    (percent: SendChipPercent) => {
      if (balanceAtomic === null) return;
      setAmount(chipAmountText(balanceAtomic, percent));
      resetTransfer();
    },
    [balanceAtomic, resetTransfer],
  );

  const handleAmount = useCallback(
    (text: string) => {
      setAmount(sanitizeAmountText(text));
      resetTransfer();
    },
    [resetTransfer],
  );

  // Typed and pasted addresses both lose leading and trailing spaces (#1120).
  const handleAddress = useCallback(
    (text: string) => {
      if (lockedRef.current) return;
      pasteRequest.current++;
      setPasteError('');
      setAddress(trimSendAddress(text));
      resetTransfer();
    },
    [resetTransfer],
  );

  const handlePaste = useCallback(async () => {
    const request = ++pasteRequest.current;
    const text = await Clipboard.getStringAsync().catch(() => null);
    if (request !== pasteRequest.current || lockedRef.current) return;
    if (!text?.trim()) {
      setPasteError(text === null ? 'Clipboard unavailable. Type an address.' : 'Clipboard is empty.');
      return;
    }
    handleAddress(text);
  }, [handleAddress]);

  const chipsDisabled = balanceAtomic === null || balanceAtomic === '0' || locked;
  // Issue #1121: the typed amount turns the error colour above the balance.
  const addressValid = toAddress !== null;
  // The USD line shows the typed amount to two cents (the mock's "≈ $" line).
  const usdText =
    amountAtomic === null ? '0.00' : (Number(amountAtomic) / 10 ** SEND_USDC_DECIMALS).toFixed(2);
  const percentage = amountAtomic === null || balanceAtomic === null || balanceAtomic === '0'
    ? 0
    : Math.min(100, Number((BigInt(amountAtomic) * 100n) / BigInt(balanceAtomic)));
  const projectedAtomic = amountAtomic !== null && balanceAtomic !== null
    ? sendBalanceAfter(balanceAtomic, amountAtomic)
    : null;
  const overBalance = amountAtomic !== null && balanceAtomic !== null && BigInt(amountAtomic) > BigInt(balanceAtomic);

  return (
    <View style={styles.panel}>
      <View style={styles.card}>
        <View style={styles.top}>
          <Text style={styles.label}>YOU SEND</Text>
          <View style={styles.topRight}>
            {balanceAtomic !== null ? (
              <View style={styles.balanceLine}>
                <Text style={styles.label}>Bal </Text>
                <RollingNumber value={balanceText(balanceAtomic)} textStyle={styles.label} />
                <Text style={styles.label}> · </Text>
              </View>
            ) : null}
            <Pressable
              onPress={() => handleChip(100)}
              disabled={chipsDisabled}
              accessibilityRole="button"
              accessibilityLabel="Send the full balance"
              accessibilityState={{ disabled: chipsDisabled }}
              hitSlop={8}
            >
              <Text style={[styles.maxLabel, chipsDisabled && styles.dimmed]}>Max</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.mid}>
          <View style={styles.pill}>
            <SwapTokenAvatar token={USDC} size={28} />
            <Text style={styles.pillLabel}>USDC</Text>
          </View>
          <AmountInput
            value={amount}
            onChangeText={handleAmount}
            precision={SEND_USDC_DECIMALS}
            unit="USDC"
            customKeypad
            showKeypad={keypadVisible}
            disabled={locked}
            accessibilityLabel="Amount to send in USDC"
            availableText={balanceAtomic === null ? 'Available balance unavailable' : `Available ${balanceText(balanceAtomic)} USDC`}
            projectedText={overBalance ? 'Projected balance unavailable · amount exceeds balance' : projectedAtomic === null ? 'Enter an amount to preview the balance' : `After send · ${balanceText(projectedAtomic)} USDC`}
            onFocus={() => setKeypadVisible(true)}
            onBlur={() => setKeypadVisible(false)}
            onDismiss={() => setKeypadVisible(false)}
          />
        </View>
        <View style={styles.bottom}>
          <Text style={styles.label}>Solana</Text>
          <Text style={styles.label}>{`≈ $${usdText}`}</Text>
        </View>
      </View>

      <View style={styles.arrow}>
        <MaterialIcons name="arrow-downward" size={16} color={color.dim} />
      </View>

      <View style={[styles.card, addressValid && styles.cardValid]}>
        <View style={styles.top}>
          <Text style={styles.label}>TO</Text>
          <Pressable
            onPress={handlePaste}
            disabled={locked}
            accessibilityRole="button"
            accessibilityLabel="Paste address from clipboard"
            style={({ pressed }) => [styles.mini, pressed && styles.pressed]}
          >
            <Text style={styles.miniLabel}>Paste</Text>
          </Pressable>
        </View>
        <TextInput
          multiline
          value={address}
          onChangeText={handleAddress}
          editable={!locked}
          placeholder="Paste a Solana address"
          placeholderTextColor={tokens.colors.textFaint}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Recipient Solana address"
          style={styles.address}
        />
        <View style={styles.bottom}>
          {pasteError || addressError ? (
            <Text style={styles.cardError} accessibilityLabel="Address error">
              {pasteError || addressError}
            </Text>
          ) : addressValid ? (
            <View style={styles.validRow}>
              <MaterialIcons name="check" size={12} color={color.positive} />
              <Text style={styles.validLabel}>Valid Solana address</Text>
            </View>
          ) : (
            <Text style={styles.label}>Solana address</Text>
          )}
        </View>
      </View>

      <StretchSlider
        min={0}
        max={100}
        step={1}
        value={percentage}
        disabled={chipsDisabled}
        formatLabel={(value) => `${value}% · ${value === 100 ? 'Max' : 'of available'}`}
        shortcuts={SEND_CHIPS.map((chip) => ({ label: chip.label, value: chip.percent }))}
        onChange={(value) => handleChip(value as SendChipPercent)}
      />

      <SendStrip
        stage={transfer.stage}
        amountLabel={amountAtomic ? sendAmountLabel(amountAtomic) : ''}
        address={address}
        rentLamports={transfer.rentLamports}
      />
      <SendSlider
        intentKey={JSON.stringify([solanaAddress, USDC.address, amountAtomic, toAddress, balanceAtomic])}
        input={{
          stage: transfer.canSign || transfer.stage !== 'idle' ? transfer.stage : 'idle',
          ready: ready && transfer.canSign,
          offReason,
          amount: amountAtomic ? sendAmountLabel(amountAtomic) : '',
          address,
          tookSeconds: transfer.tookSeconds,
        }}
        onSwipe={() => {
          pasteRequest.current++;
          return transfer.send();
        }}
        onCheck={transfer.check}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // The dark action panel, Swap's and Move's shape: the fixed 430px body
  // (mock `.composer`: 10 top, 12 sides and bottom, 8 gap, 14 radius).
  panel: {
    minHeight: 380,
    borderRadius: color.composerRadius,
    backgroundColor: color.navy,
    paddingTop: 10,
    paddingHorizontal: 12,
    paddingBottom: 12,
    gap: 4,
  },
  // Mock `.pcard`: a card on the card colour with a hairline edge; the two
  // cards share the free height.
  card: {
    flexGrow: 1,
    minHeight: 90,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.card,
    padding: 8,
    justifyContent: 'space-between',
  },
  // The address card's edge is tinted while the address is valid (mock `.pcard.pre`).
  cardValid: { borderColor: '#FFD16699' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 16 },
  topRight: { flexDirection: 'row', alignItems: 'center' },
  label: {
    fontSize: 11,
    fontFamily: 'monospace',
    letterSpacing: 0.6,
    color: color.dim,
  },
  maxLabel: {
    fontSize: 11,
    fontFamily: 'monospace',
    letterSpacing: 0.6,
    color: color.gold,
    fontWeight: '600',
  },
  dimmed: { opacity: 0.4 },
  mid: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 44,
  },
  // Mock `.pick`: a 40-tall pill with the token icon and name.
  pill: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.navy,
  },
  pillLabel: { fontSize: 15, fontWeight: '600', color: color.text },
  // Mock `.amtn`: 34px mono, right aligned.
  balanceLine: { flexDirection: 'row', alignItems: 'center' },
  bottom: {
    flexDirection: 'row-reverse',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 16,
  },
  // Mock `.addrf`: 15px mono.
  address: {
    padding: 0,
    fontSize: 15,
    fontFamily: 'monospace',
    color: color.text,
  },
  validRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  validLabel: {
    fontSize: 11,
    fontFamily: 'monospace',
    letterSpacing: 0.6,
    color: color.positive,
  },
  // Issue #823: the plain address error, in the card's bottom line while the text is invalid.
  cardError: {
    fontSize: 11,
    fontFamily: 'monospace',
    letterSpacing: 0.6,
    color: color.error,
  },
  // Mock `.flipb`: the 34px down arrow between the cards, overlapping them.
  arrow: {
    alignSelf: 'center',
    width: 34,
    height: 34,
    marginVertical: -21,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.navy,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
    elevation: 2,
  },
  // Mock `.mini`: 28-tall hairline button.
  mini: {
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: color.border,
    justifyContent: 'center',
  },
  miniLabel: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: 'monospace',
    letterSpacing: 0.5,
    color: color.text,
  },
  pressed: { opacity: 0.7 },
});
