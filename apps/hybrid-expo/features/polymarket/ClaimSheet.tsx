import { useRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { semantic, tokens } from '@/theme';
import { claimReads } from './claimReads';
import { claimIntent, claimTotals, dispatchClaim, recoverClaim, type ClaimAccount, type ClaimPick } from './claimRecovery';
import { CheckAction, ClaimConfirmation, OperationConfirm, operationsEnabled, useOperations } from './OperationConfirm';
import { operationKey, type ClaimRecord, type OperationAttempt } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { claimStatus } from './redeemErrors';

function Details({ award }: { award: ClaimRecord }) {
  const { gross, net } = claimTotals(award);
  return <>
    {award.settledAt != null && <Text style={s.note}>Settled {new Date(award.settledAt).toLocaleString()}</Text>}
    <Text style={s.total}>{gross} pUSD</Text>
    <Text style={s.note}>Gross payout for all remaining holdings in this question</Text>
    {award.legs.map(leg => <View style={s.leg} key={leg.assetId}>
      <Text style={s.text}>{leg.label}   {leg.shares} shares</Text>
      <Text style={s.text}>{leg.gross} pUSD payout</Text>
      {leg.basis != null && <Text style={s.note}>Entry cost {leg.basis} pUSD</Text>}
    </View>)}
    <Text style={s.text}>Net result before fees   {net == null ? 'Unavailable' : net + ' pUSD'}</Text>
    {award.confirmedAt != null && <Text style={s.note}>Confirmation verified {new Date(award.confirmedAt).toLocaleString()}</Text>}
    {award.creditedAt != null && <Text style={s.note}>Balance verified {new Date(award.creditedAt).toLocaleString()}</Text>}
  </>;
}

function Tracking({ row }: { row: OperationAttempt }) {
  return <>
    <Text style={s.text} accessibilityLiveRegion="polite">{claimStatus(row)}</Text>
    {!!row.transactionId && <Text selectable style={s.note}>Reference   {row.transactionId}</Text>}
    {!!row.transactionHash && <Text selectable style={s.note}>Polygon   {row.transactionHash}</Text>}
  </>;
}

// Recover even if the position disappeared between submission and restart.
// The status control has no dispatch callback, including during rollback.
export function PendingClaims({ owner, client, changed, rows }: ClaimAccount & {
  changed(): void; rows?: OperationAttempt[];
}) {
  if (!matchesOwner(client, owner)) return null;
  return <>{rows?.map(row => {
    if (row.kind !== 'claim' || !row.target || !['pending', 'prepared'].includes(row.state)) return null;
    const pick = { conditionId: row.subject, asset: row.target.assetId, proxyWallet: owner.wallet };
    const account = { owner, client };
    return <View key={row.id} style={s.leg}>
      <Text style={s.text}>Collection   {row.claim?.legs.map(l => l.label).join(' / ') ?? row.target.marketId}</Text>
      <Tracking row={row} />
      <OperationConfirm intent={claimIntent(owner, row.target)} reviewKey={row.id}
        label="" secondaryText="" eligible={false}
        verify={(attempt, current, save) => recoverClaim(account, claimReads(account, pick), attempt, current, save)}
        onResolved={changed} />
    </View>;
  })}</>;
}

type Props = { pick: ClaimPick; origin?: 'wallet' | 'detail' | 'profile'; close(): void; changed(): void };
export function ClaimSheet(props: Props) {
  const { client, tradingAddress, polygonAddress, canSignLocally, isReady, isLoading } = usePolymarketWallet();
  const { pick } = props;
  const owner = { signer: polygonAddress ?? '', wallet: pick.proxyWallet };
  if (!client || !polygonAddress || !tradingAddress || !matchesOwner(client, owner) ||
    tradingAddress.toLowerCase() !== pick.proxyWallet.toLowerCase()) return null;
  return <Review key={JSON.stringify([operationKey(owner), pick.conditionId, pick.asset])}
    {...props} client={client} owner={owner} canSign={isReady && !isLoading && canSignLocally} />;
}

function Review({ owner, client, canSign, pick, close, changed, origin = 'wallet' }: Props & ClaimAccount & { canSign: boolean }) {
  const account = { client, owner };
  const api = claimReads(account, pick);
  const { rows, error, retry, claim } = useOperations(owner, {
    origin, client, canSign, conditionId: pick.conditionId, assetId: pick.asset,
    readReview: signal => claimReads(account, pick, signal).review(),
    readAvailable: api.availableCash ? signal => claimReads(account, pick, signal).availableCash!() : undefined,
    dispatch: (review, context) => dispatchClaim(account, api, review, context),
    verify: (row, current, save) => recoverClaim(account, api, row, current, save),
    refreshAccount: () => { if (matchesOwner(client, owner)) changed(); }, onDismiss: close,
  });
  const condition = pick.conditionId.toLowerCase();
  const previous = rows?.find(row => row.kind === 'claim' && row.subject === condition);
  const active = previous && previous.state !== 'failed' ? previous : undefined;
  const title = useRef<Text>(null);
  const insets = useSafeAreaInsets();
  if (!claim) return null;
  const { review, readState: read, dismiss, retry: load } = claim;
  const { wallet } = owner;
  const award = active?.claim ?? review?.award;
  const enabled = operationsEnabled();
  return <Modal transparent visible animationType="slide" onRequestClose={dismiss} onShow={() => {
    const handle = findNodeHandle(title.current);
    if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle);
  }}>
    <View style={s.backdrop}>
      <Pressable accessible={false} style={{ flex: 1 }} onPress={dismiss} />
      <View accessibilityViewIsModal style={[s.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={s.heading}>
          <Text ref={title} accessibilityRole="header" style={s.title}>Settlement</Text>
          <CheckAction label={claim.closeLabel} onPress={dismiss} />
        </View>
        <ScrollView contentContainerStyle={s.body}>
          {review && <Text style={s.text}>{review.question}</Text>}
          {active ? <Tracking row={active} /> : <>
            {review && <Text style={s.text}>{review.status}</Text>}
            {previous?.state === 'failed' && <Text style={s.note}>Not collected. Check the current terms before trying again.</Text>}
            {read !== 'ready' && read !== 'empty' && <Text style={s.note} accessibilityLiveRegion="polite">
              {read === 'loading' ? 'Checking holdings and payout…' : read === 'stale' || review ?
                'Last verified details. Refresh before collecting.' : 'Could not verify this settlement.'}</Text>}
            {read !== 'loading' && !claim.busy && <CheckAction label={claim.retryLabel} onPress={load} />}
          </>}
          {award && <Details award={award} />}
          {claim.account.available != null && <Text style={s.note}>Available after reservations   {claim.account.available} pUSD</Text>}
          {active?.state === 'completed' && (read === 'stale' || read === 'failed') && <>
            <Text style={s.note} accessibilityLiveRegion="polite">Balance unavailable. Refresh to check current reservations.</Text>
            <CheckAction label="Refresh credited balance" onPress={load} />
          </>} 
          {!!error && <CheckAction label="Retry collection history" onPress={retry} />}
          {review?.eligible && !active && <>
            <Text style={s.note}>Collection uses every holding shown, including any shares worth zero.
              The payout is already part of account value. Only verified cash is available to spend.</Text>
            <Text style={s.note}>Receiving wallet   {wallet}</Text>
            {!enabled ? <Text style={s.note}>Collection is disabled in this preview.</Text> :
              !canSign && <Text style={s.note}>Reconnect your wallet to confirm.</Text>}
          </>}
          {active && active.state !== 'completed' && !claim.busy && <>
            <Text style={s.note} accessibilityLiveRegion="polite">{read === 'failed' || read === 'stale'
              ? 'Could not refresh collection status. Last verified details shown.' : 'Pending verification. No repeat submission.'}</Text>
            <CheckAction label="Check status" onPress={load} />
          </>}
          <ClaimConfirmation claim={claim} secondaryText={award ? claimTotals(award).gross + ' pUSD' : ''} />
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: semantic.background.nav },
  sheet: { maxHeight: '90%', backgroundColor: semantic.background.screen, paddingHorizontal: 18, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8 },
  title: { color: semantic.text.primary, fontSize: 20, fontWeight: '700' },
  text: { color: semantic.text.primary, fontSize: 16, lineHeight: 23 },
  note: { color: semantic.text.dim, fontSize: 14, lineHeight: 20 },
  body: { gap: 10, paddingBottom: 12, paddingTop: 4 },
  total: { color: tokens.colors.accent, fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
  leg: { gap: 4, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: semantic.border.muted },
});
