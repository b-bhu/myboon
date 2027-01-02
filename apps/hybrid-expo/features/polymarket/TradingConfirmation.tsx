import { allowsEntry } from '@/lib/app-availability';
import type { SecureClient } from '@polymarket/client';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import { readDraft } from './accessReads';
import { sameTarget } from './accessReturn';
import type { reviewComposerBuy } from './components/orderComposerMath';
import { recheckLimitBuy } from './limitBuy';
import { recheckMarketBuy, type BuyContext } from './marketBuy';
import { CheckAction, OperationConfirm, useOperations } from './OperationConfirm';
import { orderIntent, type OperationOwner, type OperationAttempt, type DispatchContext } from './operationGuard';
import { approveTrading, matchesOwner, recoverApproval, recoverOrder } from './operationRecovery';
import { missingBuyPermissions, missingSalePermissions, type PermissionScope } from './tradePermissions';
import type { PolymarketInspectionTarget } from './polymarket.navigation';
import { units } from './orderUnits';
import { fetchOrderbook, postReviewedOrder, reconciledOrders } from './polymarket.api';
import { OrderReceipts, useOrderReceipt } from './OrderReceiptSheet';

export { operationsEnabled } from './OperationConfirm';

type Account = { client: SecureClient; owner: OperationOwner };
type Reviewed = Extract<NonNullable<ReturnType<typeof reviewComposerBuy>>, { ok: true }>;
type Buy = Account & {
  quote: Reviewed; context: BuyContext; amount: string; limitInput: string;
};

function status({ client, owner }: Account) {
  return async (row: OperationAttempt, current: () => boolean) => {
    const valid = () => current() && matchesOwner(client, owner);
    if (row.kind === 'cancel') {
      if (!valid() || !row.orderId || row.orderId !== row.subject) return 'pending';
      const snapshot = await reconciledOrders(client);
      return valid() && snapshot.current?.() && snapshot.closedOrders?.some(item => item.id === row.orderId && !item.unverified)
        ? 'completed' : 'pending';
    }
    if (row.kind !== 'setup') return recoverOrder(client, owner, row, valid);
    return recoverApproval(client, owner, row, current);
  };
}

// Rebuild the same review from independent account, contract and depth reads.
// The protection and expiry from the original review can only get stricter.
export function submitBuy({ client, owner, quote, context, amount, limitInput }: Buy, attempt: DispatchContext) {
  if (!allowsEntry('polymarket')) return Promise.resolve('failed' as const);
  const { review } = quote;
  const verify = async () => {
    const checked = Date.now();
    const [read, book] = await Promise.all([
      readDraft(review.target, client, owner.wallet), fetchOrderbook(review.target.assetId),
    ]);
    if (!attempt.current() || !matchesOwner(client, owner) || !read || !read.access.fresh ||
        (read.access.current && !read.access.current()) ||
        read.access.venue !== 'open' || !read.access.approved) return false;
    const { rules, target, cutoff } = read;
    const fresh: BuyContext = {
      target, event: read.title, question: rules.question, termsKey: JSON.stringify([rules, read.permissionScope]),
      reference: rules.target ?? null, schedule: { sports: rules.sports, start: rules.start, windowEnd: rules.windowEnd },
      cutoff: cutoff == null ? context.cutoff : Math.min(cutoff, context.cutoff ?? Infinity),
      accountKey: context.accountKey, eligible: context.eligible, cash: read.access.availableCash,
      checked, fees: read.fees, exposure: read.exposure,
    };
    const selection = { assetId: target.assetId, conditionId: target.conditionId, book };
    return quote.mode === 'limit'
      ? !!recheckLimitBuy(quote.review, fresh, selection, Number(amount), limitInput, Date.now())
      : !!recheckMarketBuy(quote.review, fresh, selection, Number(amount), Date.now());
  };
  return postReviewedOrder(client, owner, review.order, {
    builder: review.builderCode, expires: review.expires,
    maker: units(quote.mode === 'limit' ? quote.review.principal : quote.review.order.amount) ?? 0n,
    taker: units(quote.mode === 'limit' ? quote.review.order.size : quote.review.protectedShares) ?? 0n,
  }, attempt, verify);
}

export function BuyConfirmation(props: Buy & { close: () => void; ownsDraft?: () => boolean }) {
  const { quote, owner, context, client, amount, limitInput, close } = props;
  const { review } = quote;
  const showReceipt = useOrderReceipt();
  const done = (attempt: OperationAttempt) => {
    if (props.ownsDraft && (!props.ownsDraft() || !matchesOwner(client, owner) ||
        !attempt.target || !sameTarget(attempt.target, review.target))) return;
    close();
    showReceipt?.({ client, owner, attempt });
  };
  return <OperationConfirm intent={orderIntent(owner, 'buy', review.target)}
    reviewKey={JSON.stringify([review.signature, review.expires, amount, limitInput])}
    label="Hold to buy" secondaryText={'Up to ' + amount + ' pUSD'}
    eligible={allowsEntry('polymarket') && context.eligible && matchesOwner(client, owner) && Date.now() < review.expires}
    dispatch={attempt => submitBuy(props, attempt)} verify={status(props)} onResolved={done} onRefused={done}
    onDetachedReceipt={props.ownsDraft && done} />;
}

type Setup = Account & { scope: PermissionScope; target: PolymarketInspectionTarget; refresh: () => void;
  verifySale?: () => Promise<boolean> };
export function SetupConfirmation({ client, owner, refresh, scope, target, verifySale }: Setup) {
  const { signer, wallet } = owner;
  const check = verifySale ? missingSalePermissions : missingBuyPermissions;
  const [read, set] = useState<{
    client: SecureClient; signer: string; wallet: string; scope: PermissionScope;
    check: typeof check; grants?: Awaited<ReturnType<typeof check>>;
  }>();
  const [revision, retry] = useState(0);
  useEffect(() => {
    let active = true;
    const account = { signer, wallet, scope };
    if (matchesOwner(client, account)) {
      void check(wallet, scope).then(grants => {
        if (active && matchesOwner(client, account)) set({ ...account, client, check, grants });
      }).catch(() => { if (active) set({ ...account, client, check }); });
    }
    return () => { active = false; };
  }, [client, signer, wallet, scope, revision, check]);
  if (!verifySale && !allowsEntry('polymarket')) return null;
  if (read?.client !== client || read.signer !== signer || read.wallet !== wallet || read.scope !== scope || read.check !== check)
    return <Text style={styles.text}>Checking wallet permissions…</Text>;
  const { grants } = read;
  if (!grants) return <CheckAction label="Couldn’t verify permissions. Retry" onPress={() => {
    set(undefined);
    retry(n => n + 1);
  }} />;
  const grant = grants[0];
  if (!grant) return <CheckAction label="Trading enabled. Refresh account" onPress={refresh} />;
  return <View style={styles.section}>
    <Text style={styles.text}>{grant.label} / {grants.length} remaining</Text>
    <Text style={styles.text}>Wallet {wallet}</Text>
    <Text style={styles.text}>{grant.standard === 'erc20'
      ? 'Unlimited pUSD spending permission' : 'Permission to transfer all shares on this contract'}</Text>
    <Text style={styles.text}>Token {grant.token}</Text>
    <Text style={styles.text}>{grant.standard === 'erc20' ? 'Spender ' : 'Operator '}{grant.spender}</Text>
    <Text style={styles.text}>Approves this permission only. No order will be placed.</Text>
    <OperationConfirm intent={{ owner, kind: 'setup', subject: grant.subject, target }}
      reviewKey={JSON.stringify([target, grant.subject])} label="Hold to approve"
      secondaryText={grant.label} eligible={matchesOwner(client, owner)}
      dispatch={attempt => approveTrading(client, owner, grant.subject, attempt, async () => {
        if (verifySale) return grant.standard === 'erc1155' && await verifySale();
        const fresh = await readDraft(target, client, wallet);
        return grant.standard === 'erc20' && fresh?.permissionScope === scope && sameTarget(fresh.target, target) && fresh.access.fresh &&
          fresh.access.venue === 'open' && fresh.access.approved === false;
      }, target)} verify={status({ client, owner })} onResolved={refresh} />
  </View>;
}

export function ProfileOperations({ client, owner, recoveryOnly = false }: Account & { recoveryOnly?: boolean }) {
  const { rows, error, retry } = useOperations(owner);
  if (!matchesOwner(client, owner)) return null;
  const unresolved = rows?.filter(row => (['buy', 'sell', 'setup'].includes(row.kind) || recoveryOnly) &&
    !(row.kind === 'claim' && row.target) && // Wallet's PendingClaims owns these, including rollback.
    (row.state === 'prepared' || row.state === 'pending'));
  return <>
    {error && <CheckAction label="Couldn’t load pending operations. Retry" onPress={retry} />}
    {rows && <OrderReceipts client={client} owner={owner} rows={rows} recoveryOnly={recoveryOnly} />}
    {unresolved?.map(({ id, kind, subject, target, orderId, createdAt }) => <View key={id} style={styles.section}>
      <Text style={styles.text}>{{ setup: 'Trading approval', buy: 'Buy', sell: 'Sell', cancel: 'Cancellation',
        move: 'Transfer', claim: 'Claim' }[kind]}
        {target && ' / ' + target.marketId + ' / ' + target.side.toUpperCase()} / {new Date(createdAt).toUTCString()}</Text>
      {!!orderId && <Text style={styles.text}>Order {orderId}</Text>}
      {kind === 'move' || kind === 'claim' ?
        <Text style={styles.text}>{kind === 'move' ? 'Check the original transfer in Wallet Move.' :
          'Claim pending verification. Do not submit again.'}</Text> :
        <OperationConfirm intent={{ owner, subject, kind, target }} reviewKey={id} eligible={false}
          label="" secondaryText="" verify={status({ client, owner })} />}
    </View>)}
  </>;
}

const styles = StyleSheet.create({
  section: { padding: tokens.spacing.md, gap: tokens.spacing.sm },
  text: { color: semantic.text.primary, fontSize: tokens.fontSize.sm },
});
