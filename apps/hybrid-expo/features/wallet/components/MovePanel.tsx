import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { tokens } from '@/theme';
import { PairPanel, type PairChainOption, type PairSideProps } from './PairPanel/PairPanel';
import { movePanelLists, type MovePanelChain, type MovePanelSide } from '../move-panel-lists';
import { applyMovePrefill, clearMovePrefillSide, type MovePrefillState, type MovePrefill, type MovePrefillSideState } from '../move-prefill';
import { useWalletSummary } from '../useWalletSummary';

/**
 * MovePanel — the Move mode body (issue #813, mock frame "Move"): two
 * PairPanel columns labelled From and To, each with a chain dial over the
 * launch chains only (Solana and Base — the mock's Polygon, Ethereum and
 * Arbitrum are out of launch scope) and the chain's Chain and Apps lists.
 * Move defaults From = Solana, To = Base; tapping or dragging a dial changes
 * that side's chain and its lists at once (PairPanel does the switching).
 *
 * #820: Move can also open with a side already set (Deposit fills To,
 * Withdraw fills From — the app view's Deposit / Withdraw buttons are a
 * later issue and no caller passes a prefill yet). An optional `prefill`
 * names a launch chain or a Solana app per side; move-prefill.ts turns it
 * into the starting chain, selected row and "Prefilled" tag. The dial and
 * the lists stay usable: the first dial or row change on a side clears its
 * tag and the selection follows the person.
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
  prefill,
}: {
  solanaAddress: string | null;
  evmAddress: string | null;
  prefill?: MovePrefill;
}) {
  const { summary } = useWalletSummary(solanaAddress, evmAddress);
  // One state answers both sides' chain, selected row and "Prefilled" tag.
  // The prefill is the starting state only (#820): read once, on mount.
  const [sides, setSides] = useState<MovePrefillState>(() => applyMovePrefill(prefill));

  // The person's change lands on the named side; the other side stays put.
  const updateSide = (side: Side, update: (sideState: MovePrefillSideState) => MovePrefillSideState) => {
    setSides((state) => ({
      from: side === 'from' ? update(state.from) : state.from,
      to: side === 'to' ? update(state.to) : state.to,
    }));
  };

  const selectChain = (side: Side, chainId: string) => {
    // Only the launch chains sit in MOVE_CHAINS, so anything else cannot be
    // sent by PairPanel — still, a wrong id never picks a side's chain.
    const next: MovePanelChain = chainId === 'base' ? 'base' : chainId === 'solana' ? 'solana' : sides[side].chain;
    if (next === sides[side].chain) return;
    // The selection belonged to the previous chain's lists; the dial change
    // also clears that side's "Prefilled" tag (#820).
    updateSide(side, (sideState) => clearMovePrefillSide({ ...sideState, chain: next, selectedRow: null }));
  };

  const pickRow = (side: Side, rowId: string) => {
    // A row pick keeps the person's pick and clears that side's tag;
    // re-picking the already-selected row changes nothing (#820).
    updateSide(side, (sideState) =>
      sideState.selectedRow === rowId ? sideState : clearMovePrefillSide({ ...sideState, selectedRow: rowId }));
  };

  const lists: Record<Side, MovePanelSide> = {
    from: movePanelLists(summary, sides.from.chain),
    to: movePanelLists(summary, sides.to.chain),
  };

  const column = (side: Side): PairSideProps => ({
    label: side === 'from' ? 'From' : 'To',
    chains: MOVE_CHAINS,
    selectedChainId: sides[side].chain,
    assets: [...lists[side].chainRows, ...lists[side].appRows],
    selectedAssetId: sides[side].selectedRow,
    // The "Prefilled" tag rides the prefilled side's selected row (#820); a
    // side with no selected row (a chain prefill) has nothing to tag.
    taggedAssetId: sides[side].prefilled ? sides[side].selectedRow : null,
    onChainChange: (chainId) => selectChain(side, chainId),
    onAssetChange: (assetId) => pickRow(side, assetId),
  });

  // Base side: the connected EVM address under that column (decision A); a
  // missing address leaves the column with empty lists and no line.
  const addressLines = (['from', 'to'] as const)
    .map((side) => ({ label: side === 'from' ? 'From' : 'To', address: lists[side].address }))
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
