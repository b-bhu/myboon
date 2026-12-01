import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { tokens } from '@/theme';
import { PairPanel, type PairChainOption, type PairSideProps } from './PairPanel/PairPanel';
import { movePanelLists, type MovePanelChain, type MovePanelSide } from '../move-panel-lists';
import { useWalletSummary } from '../useWalletSummary';

/**
 * MovePanel — the Move mode body (issue #813, mock frame "Move"): two
 * PairPanel columns labelled From and To, each with a chain dial over the
 * launch chains only (Solana and Base — the mock's Polygon, Ethereum and
 * Arbitrum are out of launch scope) and the chain's Chain and Apps lists.
 * Move defaults From = Solana, To = Base; tapping or dragging a dial changes
 * that side's chain and its lists at once (PairPanel does the switching).
 *
 * A Base side shows the connected EVM address and no rows (decision A, fed by
 * movePanelLists). Nothing here quotes, signs or slides — the amount/slider
 * work lands as #814/#815/#816, so a tapped row stays selected exactly like
 * the frame draws it, with no next step yet.
 */

const MOVE_CHAINS: PairChainOption[] = [
  { id: 'solana', name: 'Solana' },
  { id: 'base', name: 'Base' },
];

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

  return (
    <View style={styles.body} testID="move-panel">
      <PairPanel left={column('from')} right={column('to')} />
      {addressLines.map((line) => (
        <Text key={line.label} style={styles.address}>
          {`${line.label} · ${line.address}`}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flexShrink: 1, minHeight: 0 },
  // Same quiet mono line the wallet uses for machine values.
  address: { marginTop: 12, marginHorizontal: 8, fontSize: 10, fontFamily: 'monospace', color: tokens.colors.textDim },
});
