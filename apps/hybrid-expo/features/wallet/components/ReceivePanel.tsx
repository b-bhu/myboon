/**
 * ReceivePanel — the Wallet's Receive mode (issue #719, design wallet.html
 * `.qrcard`; #821 matches the mock's strip and Copy label; #1135 puts it in
 * the dark panel).
 *
 * One dark panel (Send's and Move's shape), holding the QR card for the
 * address the Solana | EVM toggle picks; the card holds only the toggle,
 * the QR and the address. Below the card, where the slider sits in the
 * other modes, the mock's "Works on" chain row (`ChainMarks`, #939), a
 * two-line strip (mock `.dstrip`) and the 54px Copy button (mock
 * `.copybtn`) — all on the navy panel like Swap, Move and Send. The card
 * is flex and absorbs their heights.
 * Nothing is signed in Receive, so there is no swipe and the panel body
 * height does not change.
 *
 * The QR encodes the raw address string, not a payment URI, so a scan with
 * another wallet app resolves to the same address the card shows. One 0x
 * address serves every EVM chain, so the EVM label is just "EVM" — never a
 * single chain's name.
 *
 * State comes from `receivePanelState` (pure, tested): a connected chain shows
 * the QR card, an active EVM chain without an embedded wallet says "not set
 * up yet", and everything else gets a connect prompt that opens the Wallet
 * connection sheet for that chain. The strip text and the Copy label come
 * from `receivePanelCopy` (pure, tested).
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import type { Chain } from '@/features/chain/chain.contract';
import { tokens } from '@/theme';
import SegmentedControl from '@/components/ui/SegmentedControl';
import { useWalletSheet } from '@/features/wallet/WalletSheetProvider';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { sendAddressError } from '../send-address';
import { ChainMark, type ChainMarkName } from '@/features/wallet/components/ChainMarks';
import {
  receivePanelCopy,
  receivePanelState,
  type ReceiveChain,
  type ReceivePanelStateName,
} from '@/features/wallet/components/receive-panel-state';

const NETWORK_LABEL: Record<ReceiveChain, string> = {
  solana: 'Solana',
  evm: 'EVM',
};

// Mock `recvMid`: the marks the shown address accepts, EVM order first.
const WORKS_ON: Record<ReceiveChain, readonly ChainMarkName[]> = {
  solana: ['solana'],
  evm: ['base', 'ethereum', 'arbitrum', 'polygon', 'optimism', 'bnb'],
};

function NetworkToggle({
  chain,
  onSelect,
}: {
  chain: ReceiveChain;
  onSelect: (chain: ReceiveChain) => void;
}) {
  return (
    <SegmentedControl
      variant="equal"
      options={(['solana', 'evm'] as const).map((id) => ({ key: id, label: NETWORK_LABEL[id] }))}
      selectedKey={chain}
      onValueChange={(key) => onSelect(key as ReceiveChain)}
    />
  );
}
function ConnectPrompt({ chain }: { chain: ReceiveChain }) {
  const { open } = useWalletSheet();
  const network = NETWORK_LABEL[chain];
  return (
    <View style={styles.note}>
      <Text style={styles.noteTitle}>{network} is not connected</Text>
      <Text style={styles.noteBody}>Connect a wallet to get your receive address.</Text>
      <Pressable
        onPress={() => open(chain)}
        accessibilityRole="button"
        accessibilityLabel={`Connect ${network} wallet`}
        style={({ pressed }) => [styles.connect, pressed && styles.pressed]}
      >
        <Text style={styles.connectLabel}>Connect</Text>
      </Pressable>
    </View>
  );
}

function DormantNote({ network }: { network: string }) {
  return (
    <View style={styles.note}>
      <Text style={styles.noteTitle}>{network} is not set up yet</Text>
      <Text style={styles.noteBody}>
        The EVM wallet has not been created on this device, so there is no address to receive on yet.
      </Text>
    </View>
  );
}

// One mounted button owns one eligible target. Changing the key also retires
// native presses that would otherwise release against the next button's props.
function CopyAddress({
  address,
  label,
  enabled,
  isCurrent,
}: {
  address: string;
  enabled: boolean;
  label: string;
  isCurrent: () => boolean;
}) {
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null);
  const copied = feedback === 'copied';
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const live = useRef<(() => boolean) | null>(null);
  useLayoutEffect(() => {
    live.current = enabled ? isCurrent : null;
    return () => { live.current = null; };
  }, [enabled, isCurrent]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);

  async function handleCopy() {
    if (!live.current?.()) return;
    clearTimeout(timer.current);
    const attempt = ++generation.current;
    setFeedback(null);
    const ok = await Clipboard.setStringAsync(address).catch(() => false);
    if (generation.current !== attempt || !live.current?.()) return;
    if (ok) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setFeedback(ok ? 'copied' : 'failed');
    timer.current = setTimeout(() => {
      if (generation.current === attempt) setFeedback(null);
    }, 1500);
  }

  return (
    <Pressable
      disabled={!enabled}
      onPress={handleCopy}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.copy, pressed && styles.pressed]}
    >
      <MaterialIcons
        name={copied ? 'check' : 'content-copy'}
        size={16}
        color={copied ? tokens.colors.viridian : tokens.colors.accent}
      />
      <Text style={[styles.copyLabel, copied && { color: tokens.colors.viridian }]}>
        {copied ? 'Address copied' : feedback === 'failed' ? 'Copy failed · Retry' : label}
      </Text>
    </Pressable>
  );
}

export function ReceivePanel({
  solanaAddress,
  evmAddress,
  chains,
  foreground = true,
  isCurrent,
}: {
  solanaAddress: string | null;
  evmAddress: string | null;
  chains: readonly Chain[];
  foreground?: boolean;
  isCurrent?: () => boolean;
}) {
  const [chain, setChain] = useState<ReceiveChain>('solana');
  const address = chain === 'solana' ? solanaAddress : evmAddress;
  const valid = address && (chain === 'solana' ? !sendAddressError(address) : /^0x[0-9a-f]{40}$/i.test(address));
  const state: ReceivePanelStateName =
    !valid && address
      ? 'not-connected'
      : receivePanelState({
          chain,
          solanaAddress,
          evmAddress,
          activeChains: chains,
        });
  const network = NETWORK_LABEL[chain];
  const copy = receivePanelCopy(chain);
  // Invalidate immediately, even if a blur and return are batched together.
  const epoch = useRef(0);
  const [visit, setVisit] = useState(0);
  const [active, setActive] = useState(AppState.currentState == null || AppState.currentState === 'active');
  const [focused, setFocused] = useState(true);
  const enabled = foreground && active && focused;
  const interrupt = () => setVisit(++epoch.current);
  useLayoutEffect(() => {
    const listener = AppState.addEventListener('change', (status) => {
      if (status !== 'active') interrupt();
      setActive(status === 'active');
    });
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', () => {
      interrupt();
      setFocused(false);
    }) : null;
    const focus = Platform.OS === 'android' ? AppState.addEventListener('focus', () => setFocused(true)) : null;
    return () => {
      listener.remove();
      blur?.remove();
      focus?.remove();
    };
  }, []);
  function select(next: ReceiveChain) {
    if (next !== chain) interrupt();
    setChain(next);
  }

  return (
    <View style={styles.panel}>
      <View style={styles.card}>
        <NetworkToggle chain={chain} onSelect={select} />
        {state === 'connected' && address !== null ? (
          <View style={styles.qrBody} accessibilityLabel={`${network} receive address`}>
            <View style={styles.qrTile}>
              <QRCode
                key={address}
                value={address}
                size={110}
                color={tokens.colors.walletCore}
                backgroundColor="transparent"
              />
            </View>
            <Text selectable style={styles.addr}>
              {address}
            </Text>
          </View>
        ) : null}
        {state === 'dormant-evm' ? <DormantNote network={network} /> : null}
        {state === 'not-connected' ? <ConnectPrompt chain={chain} /> : null}
      </View>
      {state === 'connected' ? (
        <>
          <View style={styles.chainRow}>
            <Text style={styles.chainRowLabel}>Works on</Text>
            {WORKS_ON[chain].map((mark) => (
              <ChainMark key={mark} chain={mark} size={24} />
            ))}
          </View>
          <View style={styles.dstrip}>
            <Text style={styles.dstripLine}>{copy.strip[0]}</Text>
            <Text style={styles.dstripLine}>{copy.strip[1]}</Text>
          </View>
          {address && (
            <CopyAddress
              key={JSON.stringify([visit, chain, address, enabled])}
              enabled={enabled}
              address={address}
              label={copy.copyLabel}
              isCurrent={() => visit === epoch.current && (isCurrent?.() ?? true)}
            />
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // The dark action panel, Swap's and Move's shape: the fixed 430px body
  // (mock `.composer`: 10 top, 12 sides and bottom, 8 gap); #1135 moves the
  // card, the "Works on" row, the strip and the Copy button off the gold
  // background onto the navy panel, like Send.
  panel: {
    minHeight: 380,
    borderRadius: color.composerRadius,
    backgroundColor: color.navy,
    paddingTop: 10,
    paddingHorizontal: 12,
    paddingBottom: 12,
    gap: 5,
  },
  card: {
    flexGrow: 1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    backgroundColor: tokens.colors.ground,
    padding: 6,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  // Design `.seg.sm`: 200 wide, hairline track, 28-tall segments.
  toggle: {
    width: 200,
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    borderRadius: 6,
    padding: 2,
  },
  toggleSegment: {
    flex: 1,
    height: 28,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleSegmentOn: { backgroundColor: tokens.colors.lift },
  toggleLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1,
    textTransform: 'uppercase',
    fontFamily: 'monospace',
    color: tokens.colors.textDim,
  },
  toggleLabelOn: { color: tokens.colors.bone },
  qrBody: { alignItems: 'center', gap: 10 },
  // Design `.qr`: light tile, dark modules, so scans resolve on any camera.
  qrTile: {
    padding: 16,
    borderRadius: 8,
    backgroundColor: tokens.colors.bone,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addr: {
    fontFamily: 'monospace',
    fontSize: 11,
    color: tokens.colors.bone,
  },
  // Design `.chainrow2`: 32 tall, "Works on" label + marks centered with an
  // 8 gap; the body's 8 gap pads the row on each side.
  chainRow: {
    minHeight: 26,
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  chainRowLabel: {
    fontSize: 11,
    fontFamily: 'monospace',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    color: tokens.colors.textDim,
  },
  // Design `.dstrip`: 52 tall, both lines dim mono 11, gap 4, padding 0 4.
  dstrip: { minHeight: 32, justifyContent: 'center', gap: 4, paddingHorizontal: 4 },
  dstripLine: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: tokens.colors.textDim,
  },
  note: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
  },
  noteTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: tokens.colors.bone,
  },
  noteBody: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    color: tokens.colors.textDim,
  },
  // Design `.copybtn`: 54 tall gold outline, radius 12 — where the slider sits.
  copy: {
    minHeight: 46,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: tokens.colors.accent,
  },
  copyLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: tokens.colors.accent,
  },
  connect: {
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.colors.accent,
    marginTop: 4,
  },
  connectLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: tokens.colors.walletCore,
  },
  pressed: { opacity: 0.7 },
});
