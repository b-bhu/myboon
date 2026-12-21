import { useState } from 'react';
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
  hidden?: boolean;
  holdings?: WalletHoldings | null;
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
  solana, mint, assetKey, hidden = false, holdings: suppliedHoldings, holdingsLoading,
  holdingsError, retry, busy = false, style, onClose, onSwap, onMove, onSend, onReceive,
}: Props & { solana: string }) {
  const [selectedAssetKey, setSelectedAssetKey] = useState(assetKey);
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

  if (data && !matches.length) return null;
  return (
    <View style={[s.panel, style]}>
      {onClose ? <Action label="Back to tokens" onPress={onClose} disabled={busy} /> : null}
      <Text style={s.title}>Your position</Text>
      <State read={state} />
      {matches.length > 1 ? (
        <View style={s.row}>
          {matches.map((item) => (
            <Action
              key={item.assetKey}
              label={item.kind === 'native' ? 'Native SOL' : 'Wrapped SOL'}
              active={selectedAssetKey === item.assetKey}
              disabled={busy}
              onPress={() => setSelectedAssetKey(item.assetKey)}
            />
          ))}
        </View>
      ) : null}
      {holding ? (
        <>
          <View style={s.row}>
            {onSwap && !(holding.kind === 'spl' && holding.mint === SOL.address) ? (
              <Action label="Swap" onPress={() => onSwap(holding.mint)} disabled={busy} />
            ) : null}
            {onMove ? <Action label="Move" onPress={() => onMove(holding)} disabled={busy} /> : null}
            {holding.mint === USDC.address && onSend ? <Action label="Send" onPress={onSend} disabled={busy} /> : null}
            {onReceive ? <Action label="Receive" onPress={onReceive} disabled={busy} /> : null}
          </View>
          <TokenDetail key={`${solana}:${holding.assetKey}`} item={holding} solana={solana} hidden={hidden} />
        </>
      ) : null}
    </View>
  );
}
