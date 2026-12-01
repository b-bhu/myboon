import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { tokens } from '@/theme';
import { SwipeToConfirm } from '@/features/swap/components/SwipeToConfirm';
import type { SwapToken } from '@/features/swap/swap.types';
import { swapTheme } from '@/features/swap/swap.theme';
import { SEND_USDC_MINT } from '../send-panel.state';
import { PairPanel, type PairChainOption, type PairSideProps } from './PairPanel/PairPanel';
import {
  MOVE_RELAY_CHAIN_IDS,
  moveSliderCopy,
  type MoveSliderCopy,
} from '../move-slider-copy';
import type { MoveQuoteInput } from '../useMoveQuote';
import { useMoveQuote } from '../useMoveQuote';
import { moveNoRouteFix, moveNoRouteCopy } from '../move-no-route';
import { movePanelLists, type MovePanelChain, type MovePanelSide } from '../move-panel-lists';
import { useWalletSummary } from '../useWalletSummary';

/**
 * MovePanel — the Move mode body (issue #813, mock frame "Move"; the slider is
 * #815, mock frames "Move" and "Fee split"): two PairPanel columns labelled
 * From and To, each with a chain dial over the launch chains only (Solana and
 * Base — the mock's Polygon, Ethereum and Arbitrum are out of launch scope)
 * and the chain's Chain and Apps lists. Move defaults From = Solana, To = Base;
 * tapping or dragging a dial changes that side's chain and its lists at once
 * (PairPanel does the switching). A Base side shows the connected EVM address
 * and no rows (decision A, fed by movePanelLists).
 *
 * Under the columns sits the Move slider, wired to `useMoveQuote`: the copy
 * comes from `moveSliderCopy`, and while a quote is live the reusable Swap
 * `SwipeToConfirm` carries the lines (its i button gives the fee-split flip).
 * Off — loading, failed, or nothing to quote — it is a static 54-tall track
 * (SendSlider's shape), tapped to retry only after a failed request, or — on a
 * rejected route with a fix chain (#819) — tapped to put the fix chain on the
 * From dial. Swiping
 * does not submit anything yet: #816 wires the completed swipe to the signing
 * step. The Move composer (typed amount, tokens) lands separately; until it
 * does there is no amount to quote, so the hook rests at `idle` and the legs
 * below are never sent.
 */

const MOVE_CHAINS: PairChainOption[] = [
  { id: 'solana', name: 'Solana' },
  { id: 'base', name: 'Base' },
];

// The Move routes the wallet's USDC — the mock's unit on both sides. Solana's
// mint is Send's USDC; Base's is the bridged USDC the quote tests fix. The
// selected-token picker arrives with the Move composer work.
const SOLANA_QUOTE_CURRENCY = SEND_USDC_MINT;
const BASE_QUOTE_CURRENCY = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

/**
 * `SwipeToConfirm` always needs a token for its default copy; the Move always
 * passes the `slider` input instead, so a stable placeholder is enough.
 */
const SWIPE_TOKEN: SwapToken = { address: 'move-slider', symbol: 'USDC', name: 'USD Coin', decimals: 6 };

type Side = 'from' | 'to';

export function MovePanel({
  solanaAddress,
  evmAddress,
}: {
  solanaAddress: string | null;
  evmAddress: string | null;
}) {
  const { summary } = useWalletSummary(solanaAddress, evmAddress);
  const [chains, setChains] = useState<Record<Side, MovePanelChain>>({ from: 'solana', to: 'base' });
  const [assets, setAssets] = useState<Record<Side, string | null>>({ from: null, to: null });

  const selectChain = (side: Side, chainId: string) => {
    // Only the launch chains sit in MOVE_CHAINS, so anything else cannot be
    // sent by PairPanel — still, a wrong id never picks a side's chain.
    const next: MovePanelChain = chainId === 'base' ? 'base' : chainId === 'solana' ? 'solana' : chains[side];
    if (next === chains[side]) return;
    setChains((state) => ({ ...state, [side]: next }));
    // The selection belonged to the previous chain's lists.
    setAssets((state) => ({ ...state, [side]: null }));
  };

  const sides: Record<Side, MovePanelSide> = {
    from: movePanelLists(summary, chains.from),
    to: movePanelLists(summary, chains.to),
  };

  const column = (side: Side): PairSideProps => ({
    label: side === 'from' ? 'From' : 'To',
    chains: MOVE_CHAINS,
    selectedChainId: chains[side],
    assets: [...sides[side].chainRows, ...sides[side].appRows],
    selectedAssetId: assets[side],
    onChainChange: (chainId) => selectChain(side, chainId),
    onAssetChange: (assetId) => setAssets((state) => ({ ...state, [side]: assetId })),
  });

  // Base side: the connected EVM address under that column (decision A); a
  // missing address leaves the column with empty lists and no line.
  const addressLines = (['from', 'to'] as const)
    .map((side) => ({ label: side === 'from' ? 'From' : 'To', address: sides[side].address }))
    .filter((line) => line.address !== null);

  const address = (chain: MovePanelChain): string | null => (chain === 'solana' ? solanaAddress : evmAddress);

  const sourceChainId = MOVE_RELAY_CHAIN_IDS[chains.from];
  const destinationChainId = MOVE_RELAY_CHAIN_IDS[chains.to];
  const quoteInput: MoveQuoteInput = {
    source: {
      chainId: sourceChainId,
      currency: chains.from === 'solana' ? SOLANA_QUOTE_CURRENCY : BASE_QUOTE_CURRENCY,
    },
    destination: {
      chainId: destinationChainId,
      currency: chains.to === 'solana' ? SOLANA_QUOTE_CURRENCY : BASE_QUOTE_CURRENCY,
    },
    // The Move composer (typed amount) lands separately; without an amount
    // the hook refuses to send and rests at `idle`.
    amount: null,
    userAddress: address(chains.from),
    recipientAddress: address(chains.to),
  };
  const move = useMoveQuote(quoteInput);
  // The no-route fix (#819): a rejected route taps through to the fix chain
  // on the From dial — the lists update at once (selectChain) and the changed
  // route refires the quote (the hook keys on the chain ids). When there is
  // no fix the tap does nothing and the track stays static.
  const noRouteFix =
    move.status === 'route_not_supported' ? moveNoRouteFix(sourceChainId, destinationChainId) : null;
  const applyNoRouteFix = noRouteFix === null ? undefined : () => selectChain('from', noRouteFix);
  const copy =
    move.status === 'route_not_supported'
      ? moveNoRouteCopy(sourceChainId, destinationChainId, move.reason ?? '')
      : moveSliderCopy(move.status, move.quote);
  // #816 wires the completed swipe to move-submit; nothing submits in #815.
  const onSwipe = useCallback(() => undefined, []);

  return (
    <View style={styles.body} testID="move-panel">
      <PairPanel left={column('from')} right={column('to')} />
      {addressLines.map((line) => (
        <Text key={line.label} style={styles.address}>
          {`${line.label} · ${line.address}`}
        </Text>
      ))}
      <MoveSlider copy={copy} onRetry={move.retry} onSwipe={onSwipe} onApplyFix={applyNoRouteFix} />
    </View>
  );
}

/**
 * MoveSlider — the Move mode's slider row. A quoted move renders the reusable
 * Swap `SwipeToConfirm` through its `slider` copy input (the strong line also
 * keys its thumb reset, so a new quote starts the swipe over); every off state
 * is the static track, tapped only when a tap does something: retry the quote
 * request after a failure, or apply the no-route fix chain (#819).
 */
function MoveSlider({
  copy,
  onRetry,
  onSwipe,
  onApplyFix,
}: {
  copy: MoveSliderCopy;
  onRetry: () => void;
  onSwipe: () => void;
  /** No route with a fix chain: the off track is a tap that flips the From dial. */
  onApplyFix?: () => void;
}) {
  if (!copy.off) {
    return (
      <SwipeToConfirm
        receiveAmount={copy.strong}
        outputToken={SWIPE_TOKEN}
        onComplete={onSwipe}
        slider={{ state: 'idle', route: copy.small, action: copy.strong, feeSplit: copy.feeSplit }}
      />
    );
  }
  const onTap = copy.retryOnTap ? onRetry : onApplyFix;
  const track = (
    <View
      accessible={onTap === undefined}
      accessibilityLabel={copy.small}
      accessibilityState={onTap === undefined ? { disabled: true } : undefined}
      style={styles.slider}
    >
      <Text style={styles.sliderSmall} numberOfLines={1}>
        {copy.small}
      </Text>
      {copy.strong !== '' ? (
        <Text style={styles.sliderStrong} numberOfLines={1}>
          {copy.strong}
        </Text>
      ) : null}
    </View>
  );
  if (onTap === undefined) return track;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copy.small} onPress={onTap} hitSlop={6}>
      {track}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { flexShrink: 1, minHeight: 0 },
  // Same quiet mono line the wallet uses for machine values.
  address: { marginTop: 12, marginHorizontal: 8, fontSize: 10, fontFamily: 'monospace', color: tokens.colors.textDim },
  slider: { marginTop: 12, height: 54, borderRadius: 10, borderWidth: 1, borderColor: swapTheme.gold, backgroundColor: swapTheme.navy, alignItems: 'center', justifyContent: 'center', gap: 3 },
  sliderSmall: { fontSize: 10, fontWeight: '500', color: swapTheme.dim },
  sliderStrong: { fontSize: 12, fontWeight: '700', color: swapTheme.text },
});
