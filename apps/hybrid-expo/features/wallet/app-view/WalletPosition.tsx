import { useLayoutEffect, useRef, useState } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { Holding, WalletHoldings } from '@myboon/shared/wallet-summary';
import { SOL, USDC } from '@/features/swap/useSwapController';
import { selectHolding } from './holding-detail';
import { Action, s, State, useWalletRead } from '../components/WalletRead';
import { TokenDetail } from '../components/HeldTokens';

type Props = {
  solana: string | null;
  mint: string;
  assetKey?: string;
  onSelectHolding?: (holding: Holding) => void;
  hidden?: boolean;
  inTray?: boolean;
  holdings?: WalletHoldings | null;
  displayValues?: ReadonlyMap<Holding, string | null>;
  actionsLocked?: boolean;
  holdingsLoading?: boolean;
  holdingsError?: string | null;
  retry?: () => void;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  onClose?: () => void;
  onSwap?: (mint: string) => void;
  onMove?: (holding: Holding) => void;
  onSend?: () => void;
  onReceive?: () => void;
};

export function WalletPosition(props: Props) {
  return props.solana ? <Position key={[props.solana, props.mint, props.assetKey].join('|')} {...props} solana={props.solana} /> : null;
}

function Position({
  solana, mint, assetKey, onSelectHolding, inTray, hidden = false, holdings: suppliedHoldings, holdingsLoading,
  displayValues, actionsLocked, holdingsError, retry, busy = false, style, onClose, onSwap, onMove, onSend, onReceive,
}: Props & { solana: string }) {
  // Protocol details share the tray's full holding identity. Standalone
  // callers own their native/wrapped switch locally.
  const [localAssetKey, setLocalAssetKey] = useState(assetKey);
  const selectedAssetKey = onSelectHolding ? assetKey : localAssetKey;
  const read = useWalletRead<WalletHoldings>(
    solana,
    suppliedHoldings === undefined ? '/wallet/holdings?' + new URLSearchParams({ solana }) : null,
  );
  const data = suppliedHoldings === undefined ? read.data : suppliedHoldings ?? undefined;
  const state = suppliedHoldings === undefined
    ? read
    : { data, loading: holdingsLoading ?? false, error: holdingsError ?? undefined, retry: retry ?? (() => {}) };
  const matches = data?.items.filter((item) => item.mint === mint) ?? [];
  const holding = selectHolding(matches, mint, selectedAssetKey);

  const locked = busy || !!actionsLocked;
  // Retained presses from an earlier price, account or quantity snapshot
  // cannot dispatch. Standalone details keep their existing behavior.
  const current = useRef<object | null>(null);
  const frame = {};
  useLayoutEffect(() => {
    current.current = frame;
    return () => { current.current = null; };
  });
  function switchHolding(item: Holding) {
    if (busy || item.assetKey === selectedAssetKey) return;
    if (!onSelectHolding) return setLocalAssetKey(item.assetKey);
    if (current.current !== frame) return;
    current.current = null;
    onSelectHolding(item);
  }
  function run(action: () => void) {
    if (locked || (displayValues && current.current !== frame)) return;
    if (displayValues) current.current = null;
    action();
  }

  if (data && !matches.length) return null;
  return (
    <View style={[s.panel, style]}>
      {onClose ? <Action label="Back to tokens" onPress={onClose} disabled={busy} /> : null}
      {!inTray && <Text style={s.title}>Your position</Text>}
      <State read={state} />
      {matches.length > 1 ? (
        <View style={s.row}>
          {matches.map((item) => (
            <Action
              key={item.assetKey}
              label={item.kind === 'native' ? 'Native SOL' : 'Wrapped SOL'}
              active={selectedAssetKey === item.assetKey}
              disabled={busy}
              onPress={() => switchHolding(item)}
            />
          ))}
        </View>
      ) : null}
      {holding ? (
        <>
          {!inTray && <View style={s.row}>
            {onSwap && !(holding.kind === 'spl' && holding.mint === SOL.address) ? (
              <Action label="Swap" onPress={() => run(() => onSwap(holding.mint))} disabled={locked} />
            ) : null}
            {onMove ? <Action label="Move" onPress={() => run(() => onMove(holding))} disabled={locked} /> : null}
            {holding.mint === USDC.address && onSend ? <Action label="Send" onPress={() => run(onSend)} disabled={locked} /> : null}
            {onReceive ? <Action label="Receive" onPress={() => run(onReceive)} disabled={locked} /> : null}
          </View>}
          <TokenDetail
            inTray={inTray}
            key={[solana, holding.assetKey].join(':')}
            item={displayValues ? { ...holding, valueUsd: displayValues.get(holding) ?? null } : holding}
            solana={solana}
            hidden={hidden}
          />
        </>
      ) : null}
    </View>
  );
}
