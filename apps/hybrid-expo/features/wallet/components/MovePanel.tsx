import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Connection, type VersionedTransaction } from '@solana/web3.js';
import { tokens } from '@/theme';
import { SwipeToConfirm } from '@/features/swap/components/SwipeToConfirm';
import { swapReceiptLine } from '@/features/swap/swap.display';
import type { SwapToken } from '@/features/swap/swap.types';
import { swapTheme } from '@/features/swap/swap.theme';
import { SOLANA_RPC, SOLANA_RPC_WS } from '@/features/perps/pacific.config';
import { useWallet } from '@/hooks/useWallet';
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
import { applyMovePrefill, clearMovePrefillSide, type MovePrefillState, type MovePrefill, type MovePrefillSideState } from '../move-prefill';
import { useWalletSummary } from '../useWalletSummary';
import { submitMoveQuote, signMoveStep } from '../move-submit';
import { MOVE_STILL_RUNNING, type MoveProgressLabel } from '../move-status';
import { moveEndCopy, type MoveEndCopy } from '../move-end-copy';
import { useMoveStatus } from '../useMoveStatus';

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
 * #820: Move can also open with a side already set (Deposit fills To,
 * Withdraw fills From — the app view's Deposit / Withdraw buttons are a
 * later issue and no caller passes a prefill yet). An optional `prefill`
 * names a launch chain or a Solana app per side; move-prefill.ts turns it
 * into the starting chain, selected row and "Prefilled" tag. The dial and
 * the lists stay usable: the first dial or row change on a side clears its
 * tag and the selection follows the person.
 *
 * Under the columns sits the Move slider, wired to `useMoveQuote`: the copy
 * comes from `moveSliderCopy`, and while a quote is live the reusable Swap
 * `SwipeToConfirm` carries the lines (its i button gives the fee-split flip).
 * Off — loading, failed, or nothing to quote — it is a static 54-tall track
 * (SendSlider's shape), tapped to retry only after a failed request, or — on a
 * rejected route with a fix chain (#819) — tapped to put the fix chain on the
 * From dial. A completed swipe on an idle, quoted move (#816) calls
 * `submitMoveQuote`: the phone signs the quote's step through the #812 path
 * and sends it, keeping the Relay request id for the poller that starts.
 * While signing and submitting the dials and lists lock (PairPanel's
 * `locked`), the slider shows the locked "Signing" lines, and a cancelled
 * signature returns to the plain swipe with the quote still shown. After the
 * confirmed send (#817) `useMoveStatus` polls `GET /wallet/move/status` every
 * 3 seconds: the slider shows "Step n of N" over the step name — "Still
 * running" once the 10-minute cap stopped a poll that never saw `final` —
 * and #818 ends it: a done move turns the slider green, the small line
 * "Done · {fees} fees · took {elapsed}" over "+{received} USDC in
 * {destination}" (`moveEndCopy`), the chips line above it a one-line
 * receipt, and a failed move names the last known step — "money is safe"
 * for Relay `refund`, "refund failed" when the refund itself failed — and
 * is tapped to retry: a fresh quote for the same From / To / amount
 * (`useMoveQuote`'s retry), never a re-sign of the expired one; when the
 * fresh quote answers `quoted` the slider is back on #815's idle copy. The
 * locked controls release once the move is done or failed, and the local
 * submit failure keeps its "Signing failed" stand-in line but taps out the
 * same fresh-quote recovery (#816 handed the retry to this issue). The Move
 * composer (typed amount, tokens) lands separately; until it does there is no
 * amount to quote, so the hook rests at `idle`, the legs below are never sent
 * and no swipe can start.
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

/** What MoveSlider renders: the quote's copy, the sign-and-submit stand-ins, or the #818 end screens. */
type MoveSliderStage = 'idle' | 'signing' | 'progress' | 'capped' | 'submit-failed' | 'failed' | 'done';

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

  // #816's sign-and-submit state. `runningMove` is the move in flight: it
  // seeds the quote's Relay request id when the swipe completes, so the lock
  // and the pending slider hold at once, and the confirmed send leaves it
  // standing — the kept id #817's poller reads. A cancelled or failed attempt
  // clears it again, so nothing to keep is ever left behind (the pure helper
  // enforces the same never-store rule on its result). `failedRequestId`
  // carries the local failed stand-in until #818 replaces it.
  // `submittedRequestId` receives the id once the send itself confirmed
  // (#817): it starts the status poller, and a signing attempt still in
  // flight polls nothing.
  const [runningMove, setRunningMove] = useState<string | null>(null);
  const [failedRequestId, setFailedRequestId] = useState<string | null>(null);
  const [submittedRequestId, setSubmittedRequestId] = useState<string | null>(null);
  // #818's frozen end instant: the wall clock when the final status landed.
  // The receipt's "took" and its clock-of-day both derive from it against the
  // submit instant, so re-renders never tick a frozen receipt.
  const submittedAtRef = useRef<number | null>(null);
  const [endAtMs, setEndAtMs] = useState<number | null>(null);
  const endElapsedMs =
    endAtMs !== null && submittedAtRef.current !== null ? Math.max(0, endAtMs - submittedAtRef.current) : null;
  const liveMove = runningMove !== null;

  const wallet = useWallet();
  // Privy hands over no Connection (only MWA sessions carry one); the send
  // side builds the send connection the same way (useSendTransfer).
  const connection = useMemo(
    () => wallet.connection ?? new Connection(SOLANA_RPC, { commitment: 'confirmed', wsEndpoint: SOLANA_RPC_WS }),
    [wallet.connection],
  );
  const signTransaction = wallet.signTransaction as
    | ((transaction: VersionedTransaction) => Promise<VersionedTransaction>)
    | null;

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
    // The in-flight lock (mock group 3, "In progress"): dials, lists and
    // chips freeze while the move runs (#816).
    locked: liveMove,
  });

  // Base side: the connected EVM address under that column (decision A); a
  // missing address leaves the column with empty lists and no line.
  const addressLines = (['from', 'to'] as const)
    .map((side) => ({ label: side === 'from' ? 'From' : 'To', address: lists[side].address }))
    .filter((line) => line.address !== null);

  const address = (chain: MovePanelChain): string | null => (chain === 'solana' ? solanaAddress : evmAddress);

  const sourceChainId = MOVE_RELAY_CHAIN_IDS[sides.from.chain];
  const destinationChainId = MOVE_RELAY_CHAIN_IDS[sides.to.chain];
  const quoteInput: MoveQuoteInput = {
    source: {
      chainId: sourceChainId,
      currency: sides.from.chain === 'solana' ? SOLANA_QUOTE_CURRENCY : BASE_QUOTE_CURRENCY,
    },
    destination: {
      chainId: destinationChainId,
      currency: sides.to.chain === 'solana' ? SOLANA_QUOTE_CURRENCY : BASE_QUOTE_CURRENCY,
    },
    // The Move composer (typed amount) lands separately; without an amount
    // the hook refuses to send and rests at `idle`.
    amount: null,
    userAddress: address(sides.from.chain),
    recipientAddress: address(sides.to.chain),
  };
  const move = useMoveQuote(quoteInput);
  // The status poller (#817): polls only once the confirmed send handed it a
  // request id; the quote's passed-through Relay steps give N (a quote that
  // went away falls back to N = 2).
  const moveStatus = useMoveStatus({ requestId: submittedRequestId, quote: move.quote });
  // A new quote (a different request id) or a quote that went away resets the
  // failed stand-in to idle — its only way back; the stand-in has no retry UI
  // beyond that (#818 owns retry). A running move's kept id outlives its
  // quote: the move is live on Relay whether or not the panel still shows it.
  useEffect(() => {
    if (failedRequestId === null) return;
    if (move.status !== 'quoted' || move.quote?.requestId !== failedRequestId) {
      setFailedRequestId(null);
    }
  }, [failedRequestId, move.status, move.quote?.requestId]);
  // #818's end screens belong to the quote they were submitted from: a fresh
  // quote (the retry's, a different request id) or the quote going away
  // returns the slider to #815's idle copy. A move still polling outlives its
  // quote (#817) — the reset waits for that move's `final`.
  useEffect(() => {
    if (submittedRequestId === null) return;
    const last = moveStatus.lastStatus;
    if (last === null || !last.final) return;
    if (move.status !== 'quoted' || move.quote?.requestId !== submittedRequestId) {
      submittedAtRef.current = null;
      setEndAtMs(null);
      setSubmittedRequestId(null);
    }
  }, [submittedRequestId, moveStatus.lastStatus, move.status, move.quote?.requestId]);
  // The final status lands (#817 stops the poll; the answer stays on screen):
  // the receipt's clock freezes, and the locked controls release — done or
  // failed, the move is over.
  useEffect(() => {
    const last = moveStatus.lastStatus;
    if (last === null || !last.final || endAtMs !== null || submittedAtRef.current === null) return;
    if (last.state !== 'done' && last.state !== 'failed') return;
    setEndAtMs(Date.now());
    setRunningMove(null);
  }, [moveStatus.lastStatus, endAtMs]);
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
  // The ended move's copy (#818): from the last polled status against the
  // frozen end instant, while the quote it was submitted from is still the one
  // on the slider. `moveEndCopy` is null while the poll still runs — the last
  // progress line holds the row until the end copies exist.
  const endStatus =
    moveStatus.lastStatus !== null && moveStatus.lastStatus.final && moveStatus.lastStatus.state !== 'pending'
      ? moveStatus.lastStatus
      : null;
  const endCopy =
    submittedRequestId !== null &&
    move.quote !== null &&
    move.quote.requestId === submittedRequestId &&
    endStatus !== null &&
    endElapsedMs !== null
      ? moveEndCopy(endStatus, move.quote, endElapsedMs)
      : null;
  // The receipt line's clock of day, the moment the final status landed.
  const endReceipt = endCopy !== null && endCopy.kind === 'done' && endCopy.receipt !== null ? endCopy.receipt : null;
  const receiptClock =
    endAtMs === null
      ? ''
      : new Date(endAtMs).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  // The slider's stage: a failed submit its "Signing failed" stand-in (tapped
  // for a fresh quote, #818), the ended move its receipt or failed retry
  // screens, the submitted move its polled progress — "Still running" once
  // capped — a move still being signed the locked "Signing" stand-in,
  // everything else the quote's copy. The stand-in stays up until the
  // poller's first answer: before that there is no real step to show.
  const sliderStage: MoveSliderStage =
    failedRequestId !== null
      ? 'submit-failed'
      : endCopy !== null
        ? endCopy.kind
        : moveStatus.capped
          ? 'capped'
          : moveStatus.progress !== null
            ? 'progress'
            : liveMove
              ? 'signing'
              : 'idle';
  // The completed swipe (#815) on an idle, quoted move (#816): sign the
  // quote's step through the #812 path and submit it. The swipe seeds the
  // running move with the quote's Relay request id; a confirmed send keeps it
  // standing for #817, the person turning the signature down sends nothing
  // and returns the slider to the quote's swipe, and a failure shows the
  // stand-in. A running or failed move is the lock: a second swipe cannot
  // start from it.
  const onSwipe = useCallback(() => {
    if (runningMove !== null || failedRequestId !== null) return;
    // A Solana-origin session address is the quote's side address; a live
    // quote (which the hook refuses without it) implies it is present.
    if (move.status !== 'quoted' || move.quote === null || solanaAddress === null) return;
    const quote = move.quote;
    setRunningMove(quote.requestId);
    void submitMoveQuote(quote, signMoveStep({ connection, signTransaction, userAddress: solanaAddress })).then(
      (result) => {
        if (result.ok) {
          // The send was confirmed: the kept id stays standing (#816) and
          // starts the status poller (#817); the receipt's clock starts here
          // and runs to the final status (#818).
          submittedAtRef.current = Date.now();
          setEndAtMs(null);
          setSubmittedRequestId(quote.requestId);
          return;
        }
        setRunningMove(null);
        if (result.reason === 'failed') {
          setFailedRequestId(quote.requestId);
        }
      },
    );
  }, [runningMove, failedRequestId, move.status, move.quote, connection, signTransaction, solanaAddress]);

  return (
    <View style={styles.body} testID="move-panel">
      <PairPanel left={column('from')} right={column('to')} />
      {addressLines.map((line) => (
        <Text key={line.label} style={styles.address}>
          {`${line.label} · ${line.address}`}
        </Text>
      ))}
      {endReceipt !== null ? (
        // The chips become a one-line receipt while the move is done (#818,
        // mock frame "Done (receipt)"); the amounts come frozen from the copy.
        <Text
          accessibilityLabel={swapReceiptLine({ sent: endReceipt.sent, got: endReceipt.got, time: receiptClock })}
          numberOfLines={1}
          style={styles.receipt}
        >
          {swapReceiptLine({ sent: endReceipt.sent, got: endReceipt.got, time: receiptClock })}
        </Text>
      ) : null}
      <MoveSlider
        copy={copy}
        onRetry={move.retry}
        onSwipe={onSwipe}
        onApplyFix={applyNoRouteFix}
        stage={sliderStage}
        progress={moveStatus.progress}
        end={endCopy}
      />
    </View>
  );
}

// #816's locked in-flight copy (the decision): the one step this issue signs,
// labelled "Signing". The stand-in holds the slider row while the attempt is
// in flight, and after a confirmed send until #817's poller answers.
const SIGNING_SMALL = 'Step 1 of 1';
const SIGNING_STRONG = 'Signing';
// The failed stand-in's line, kept from #816: a local submit failure has no
// polled step to name; #818 gives the track its tap — a fresh quote.
const FAILED_SMALL = 'Signing failed';

/**
 * MoveSlider — the Move mode's slider row. A quoted move renders the reusable
 * Swap `SwipeToConfirm` through its `slider` copy input (the strong line also
 * keys its thumb reset, so a new quote starts the swipe over); every off state
 * is the static track, tapped only when a tap does something: retry the quote
 * request after a failure, or apply the no-route fix chain (#819). The
 * sign-and-submit stage (#816) is a static track: "Signing" while the move is
 * in flight; the polling stages (#817, mock frame "In progress") show the
 * polled "Step n of N" over the step name, or the plain "Still running" line
 * once the cap stopped the poll — never tappable.
 */
function MoveSlider({
  copy,
  onRetry,
  onSwipe,
  onApplyFix,
  stage,
  progress,
  end,
}: {
  copy: MoveSliderCopy;
  onRetry: () => void;
  onSwipe: () => void;
  /** No route with a fix chain: the off track is a tap that flips the From dial. */
  onApplyFix?: () => void;
  stage: MoveSliderStage;
  /** The poller's lines (#817); null while no status has landed yet. */
  progress: MoveProgressLabel | null;
  /** The ended move's copy (#818); non-null only when stage is 'done' or 'failed'. */
  end: MoveEndCopy | null;
}) {
  if (stage === 'signing') {
    return staticSlider(SIGNING_SMALL, SIGNING_STRONG);
  }
  if (stage === 'submit-failed') {
    // The local submit failure keeps #816's stand-in line; the tap is #818's
    // — ask for a fresh quote for the same From / To / amount.
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={FAILED_SMALL} onPress={onRetry} hitSlop={6}>
        {staticSlider(FAILED_SMALL, '', false)}
      </Pressable>
    );
  }
  if (stage === 'done' || stage === 'failed') {
    // The ended move (#818). A done end is the green receipt track; a failed
    // end is the error track whose tap is the copy's own fresh-quote retry.
    // An end without renderable copy holds on the poller's last line.
    if (end === null || stage !== end.kind) {
      return staticSlider(progress?.small ?? '', progress?.strong ?? '');
    }
    if (stage === 'done') {
      return staticSlider(end.small, end.strong, true, 'done');
    }
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={end.small} onPress={onRetry} hitSlop={6}>
        {staticSlider(end.small, end.strong, false, 'failed')}
      </Pressable>
    );
  }
  if (stage === 'progress' || stage === 'capped') {
    return staticSlider(progress?.small ?? '', stage === 'capped' ? MOVE_STILL_RUNNING : progress?.strong ?? '');
  }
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
  const track = staticSlider(copy.small, copy.strong, onTap === undefined);
  if (onTap === undefined) return track;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copy.small} onPress={onTap} hitSlop={6}>
      {track}
    </Pressable>
  );
}

/** The two-line static track: the quote's off states, the stand-ins, the polled progress and the #818 end screens. */
function staticSlider(small: string, strong: string, locked = true, tone: 'neutral' | 'done' | 'failed' = 'neutral') {
  return (
    <View
      // A tappable off track stays silent itself — its wrapping Pressable
      // carries the button role; locked tracks read out as disabled.
      accessible={locked}
      accessibilityLabel={small !== '' ? small : strong}
      accessibilityState={locked ? { disabled: true } : undefined}
      style={[
        styles.slider,
        tone === 'done' ? styles.sliderDone : tone === 'failed' ? styles.sliderFailed : null,
      ]}
    >
      {small !== '' ? (
        <Text style={styles.sliderSmall} numberOfLines={1}>
          {small}
        </Text>
      ) : null}
      {strong !== '' ? (
        <Text
          style={[styles.sliderStrong, tone === 'done' ? styles.sliderDoneStrong : tone === 'failed' ? styles.sliderFailedStrong : null]}
          numberOfLines={1}
        >
          {strong}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flexShrink: 1, minHeight: 0 },
  // Same quiet mono line the wallet uses for machine values.
  address: { marginTop: 12, marginHorizontal: 8, fontSize: 10, fontFamily: 'monospace', color: tokens.colors.textDim },
  slider: { marginTop: 12, height: 54, borderRadius: 10, borderWidth: 1, borderColor: swapTheme.gold, backgroundColor: swapTheme.navy, alignItems: 'center', justifyContent: 'center', gap: 3 },
  sliderSmall: { fontSize: 10, fontWeight: '500', color: swapTheme.dim },
  sliderStrong: { fontSize: 12, fontWeight: '700', color: swapTheme.text },
  // #818's end screens: the done track fills the mock's green tint (positive
  // at 0x1A), the failed track borrows the error border, and both recolour the
  // strong line accordingly.
  sliderDone: { borderColor: swapTheme.positive, backgroundColor: `${swapTheme.positive}1A` },
  sliderDoneStrong: { color: swapTheme.positive },
  sliderFailed: { borderColor: swapTheme.error },
  sliderFailedStrong: { color: swapTheme.error },
  // The one-line receipt that replaces the chips while the move is done.
  receipt: { marginTop: 12, marginHorizontal: 8, fontSize: 10, color: swapTheme.dim },
});
