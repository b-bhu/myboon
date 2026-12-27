# Phoenix trading foundation

Issue #1487. All paths below are relative to /perps/phoenix/v2. This API prepares unsigned Solana transactions. Only the two registration paths send a wallet-signed transaction through Phoenix for onboarder co-signing. Exchange fills, chart/UI work and continuous portfolio subscriptions are separate.

See [Profile reads](./PROFILE.md) for the V2 dollar P&L and unified history endpoints, coverage and pagination.

## Configuration and rollout

- Use Node 22.13+ with node:sqlite. PHOENIX_JOURNAL_PATH is the absolute path of a writable SQLite database on persistent storage. All API processes handling this wallet must use the same file on one host with working file locks. Do not enable separate per-replica journals. Move the atomic claim/compare-and-set operations to a shared transactional database before running independent write replicas. Without a path the new write endpoints fail closed. Protect file permissions and restrict write access to the authenticated wallet at the API gateway before enabling writes. A public client able to reserve an arbitrary wallet can otherwise temporarily block its builds.
- PHOENIX_REFERRAL_CODE is optional. User-funded referral registration uses the connected wallet signature. Neither the public activation permission request nor the signed activate-tx submission needs a Phoenix login or bearer token. No referral text field or signing key is needed. Use the trader as fee and rent payer.
- Configure PHOENIX_API_BASE and PHOENIX_RPC_URL for the same network. RPC must support account reads, simulation, fee estimates, block heights, signature and transaction history. Keep PHOENIX_BUILDER_AUTHORITY, PHOENIX_BUILDER_PDA_INDEX and PHOENIX_BUILDER_SUBACCOUNT_INDEX separate from the trader. Registration, program ownership, active flag, fee and destination are checked on-chain. Rise 0.16.2 replaces 0.4.9 for referral transactions, current V1 metadata, margin and Flight support.
- Roll out reads and preview first. Validate one authorized wallet end to end, compare the transaction fee and rent disclosures, simulated account changes and final balances before wider rollout. Track stale state, fallback, simulation failures, duplicate claims, verified builder destinations and confirmation failures without recording signed payloads or session data.
- Roll back by stopping new preparations, reconciling or letting outstanding blockhashes expire, and reverting API and lockfile together. Preserve the journal until every in-flight submission is reconciled. No automatic fund movement on rollback.

## Client sequence

1. GET /accounts/{authority}. Check status. Unavailable or inconsistent responses require retry, never onboarding. A ready wallet, including a zero balance, skips registration. A restricted wallet cannot open new risk. Account version 1 covers portfolio 0 with distinct cross and isolated rows. Index and slot are explicit.
2. For unregistered or activation_required, POST /registration with {"authority":"<wallet>"}. Show the returned attribution, payer, rent and network fee in lamports. Configured referrals are applied automatically. Keep the Phoenix onboarder signature slot empty for the upstream co-signature. The mobile app sends `requireReferral: true` on preparation. This rejects missing configuration or standard registration before reserving a transaction. Other clients can omit this option to retain standard registration when no code exists. Offer {"authority":"<wallet>","standard":true} after referral unavailability, ineligibility or exhaustion. Require fresh consent. Never retry automatically after wallet rejection.
3. Have the user sign the exact unsignedTransaction, preserving the Phoenix onboarder signer slot. POST /submit with {"authority":"<wallet>","transaction":"<signed base64>"}. An ambiguous response or duplicate returns reconciliation status. Refresh state and signature before retry. Never infer registration from a successful deposit instruction build.
4. POST /transfer with {"authority":"<wallet>","action":"deposit","subaccountIndex":0,"amountUsdc":"125.50"}. Other actions are withdraw (cross), add and remove (child), sweep (idle child, omit amount). Amounts are decimal USDC, up to six places. The SDK receives integer millionths. Respect withdrawal availability, cooldown and withdrawable collateral. A transaction confirmation does not guarantee the withdrawal queue has paid the destination. Reconcile balances and collateral history before marking a queued withdrawal received.
5. POST /preview and then /order with the same intent. Preview does not reserve a child. The build resolves it again, compiles and simulates the complete transaction, and locks the resulting message until finalized reconciliation or blockhash expiry. Render the final values before requesting the wallet signature. Example intents:

~~~json
{"authority":"<wallet>","symbol":"BTC","side":"long","marginMode":"isolated","marginUsdc":"100","leverage":5,"orderType":"market","slippageBps":50}
{"authority":"<wallet>","symbol":"BTC","side":"short","marginMode":"cross","notionalUsd":"500","orderType":"limit","limitPrice":"45000"}
{"authority":"<wallet>","symbol":"BTC","side":"short","marginMode":"isolated","subaccountIndex":2,"reduceOnly":true,"orderType":"market","slippageBps":50}
~~~

6. For orders and transfers the client signs and sends the exact compiled transaction directly. Do not replace blockhash or reassemble an expired bundle. GET /accounts/{authority}?signature={signature} to reconcile. A finalized matching message clears its reservation after a sufficiently recent snapshot. On timeout, cancellation or restart, consult pending and the last known signature. If no signature exists, wait for expiry and re-read state before building again. An expired draft does not prove execution failed.
7. A fresh child is registered, synced, funded and traded atomically. A failed transaction rolls back those instructions. After a partial fill or cancel, refresh positions, exits, orders and collateral. Keep the child while exposure remains. A full reduce-only close appends the conditional child sweep. If funds remain after the last order is canceled, wait for the crank or request sweep after checking idle status. Do not repeat a completed transfer.

## SDK execution and TP/SL recovery

V2 uses Rise 0.16.2 order flows with the reviewed subaccount, lots, limit ticks and minimum fill. A protected market entry adds the fixed-size conditional in the same transaction. A protected limit uses the linked order flow. An isolated market close uses the close-and-sweep flow. A sweep can leave collateral behind while the account is still in use. Wallet Move and V2 share cross collateral builders and withdrawal checks, while Wallet retains its own signing workflow.

GET /accounts/{authority}/exit-setup/{index} is a read-only rent estimate for the derived conditional collection. It neither asserts an active position nor reserves an intent. When the collection is missing, the SDK creation instruction determines the rent size. Setup failures log the stage, elapsed time, subaccount index, minimum slot when present, and sanitized cause. EXIT_SETUP_COLLECTION_UNAVAILABLE indicates a failed collection read or decode. EXIT_SETUP_RENT_UNAVAILABLE indicates a rent RPC failure. A failed estimate must never be treated as zero rent.

POST /exits still checks the latest trader snapshot, position sequence, signed lots, active legs and exact rent before preparing a transaction. A minimum-context-slot error gets one read retry at the same slot floor. A changed sequence requires a new user decision even when direction, size, entry and existing triggers match. An edit replaces validated whole-position protection atomically. Partial or linked exits require their own cancellation path.

The mobile profile stores the signature and expected outcome before broadcasting an exit or cancellation. On return it checks that signature and the actual position or order. A confirmed transaction alone does not establish active protection. Reconciliation never rebroadcasts.

## Risk and execution semantics

- All quote metrics are USD except labeled USDC amounts. Gross leverage is absolute mark exposure divided by equity. Margin utilization is initial margin divided by effective collateral. Available trading margin is positive remaining effective collateral after initial margin. Withdrawal uses the venue’s separate withdrawableQuoteCollateral. Missing values stay null. Aggregated equity sums account portfolio values once.
- Quotes and state must be within 32 slots of the reference RPC slot. Sizes round down to base lots. Prices respect base lot decimals and quote tick units. Market orders use the opposing best price with bounded depth and a directional slippage limit. Limit orders use the entered price. Resting exposure is included in tier checks. Projected free margin conservatively reserves the new requirement and fees, without netting possible offsets. Actual simulation is authoritative. The isolated liquidation projection assumes one fill at reference and no other exposure in the child. Cross liquidation projection is null. Use venue risk after fills.
- Fee previews use published market rates and the on-chain Flight rate. Individual discounts, partial executions and actual fill prices can change realized cost. Market fills settle directly, crossing limits may settle partly directly and partly pending, resting or conditional fills settle pending. Referral attribution is separate from Flight. Never infer revenue from a successful build.
- Existing v1-style /tx/market-order and /tx/limit-order callers retain compatibility for base quantities. They reject explicit margin/exit intent fields. The historical raw reduce-only bypass (d11f2411) remains available to legacy exits. That commit gives no rationale. The newer SDK wraps both ordinary and conditional instructions. V2 checks builder and trader attribution including reduce-only. If the builder is unavailable, the legacy raw reduce-only route remains available for risk reduction. Migrate clients to /preview and /order before retiring those paths. Legacy invite routes are compatibility only.

## Reconciliation and data completeness

- The server saves the fee payer signature and submission flag together before contacting Phoenix. Submitted rows survive expiry. The account and build routes query signature history and refresh account state. Another registration requires confirmed inactivity plus finalized failure or an expired blockhash with no signature in history. On RPC failure retain the pending record. Legacy submitted rows without signatures require manual investigation if the account remains inactive.
- A V1 snapshot supersedes legacy balances, positions, orders and exits together. If a subaccount has no usable margin, portfolio equity is unavailable.
- Both withdrawal routes check cooldown and simulate the compiled message. Rise 0.16.2 reports program error 37122 for an existing pending withdrawal. The queue header is global and escrow requests are unrelated. Simulation checks eligibility at one slot, without directly reading the queue entry or proving settlement. Before rollout verify a wallet with a known queued request receives WITHDRAWAL_PENDING on both routes and succeeds after settlement. RPC failure or missing evidence blocks preparation.
- Post-fill trigger prices must be tick aligned and on the correct side of the current mark, including profitable stops. Fixed quantities must fit the latest confirmed position.

## Evidence

Run pnpm --filter @myboon/api typecheck and pnpm --filter @myboon/api test. Fixtures exercise the V1 merge, balances, authorization states, signup submission and timeout, journal contention, market/limit order packets on both sides, isolated allocation, reduction, return of idle collateral and invalid protection.

Read-only checks against the repository default authority found an active 1 bp Flight account and matching collector. Public V1 and orderbook data plus synthetic available balances produced unsigned cross and isolated BTC packets. No production signing, funded trade, referral attribution, rent payment, queue processing, or revenue collection was verified. Verify deployed overrides separately.

[Accounts](https://docs.phoenix.trade/sdk/accounts) · [Registration](https://docs.phoenix.trade/sdk/register) · [Collateral](https://docs.phoenix.trade/sdk/collateral) · [Risk](https://docs.phoenix.trade/sdk/margin) · [Flight](https://docs.phoenix.trade/builder-codes) · [Referrals](https://docs.phoenix.trade/incentive-programs/referral-program)

## Protected entry (#1505)

**Rollout blocked pending program evidence.** The local SDK tests do not execute Phoenix, Flight, rent allocation or the crank. Verify PX44–PX47 in the [QA protocol](https://github.com/b-bhu/myboon/issues/1505#issuecomment-7999583275) before enabling this release. The existing V2 request paths and Flight configuration are unchanged.

Send either or both exit fields as positive USD decimal strings. The UI converts percentages. For BTC at 50000, examples for POST /preview then /order include

~~~json
{"authority":"<wallet>","symbol":"BTC","side":"long","marginMode":"isolated","marginUsdc":"100","leverage":5,"orderType":"market","slippageBps":50,"takeProfit":"52000","stopLoss":"48000"}
{"authority":"<wallet>","symbol":"BTC","side":"short","marginMode":"cross","notionalUsd":"500","orderType":"limit","limitPrice":"50000","takeProfit":"48000","stopLoss":"52000"}
~~~

Both responses include preview.protection. Without exits this remains "none". With exits review the entire final response before signing. Example for the first request with 0.10 ticks and 0.0001 BTC per lot, using illustrative asset ID, addresses and rent

~~~json
{
  "status":"proposed","attachment":"position","settlement":"pending",
  "traderPdaIndex":0,"subaccountIndex":1,"symbol":"BTC","assetId":1,
  "trader":"<child>","collection":"<conditional PDA>","feePayer":"<wallet>",
  "createCollection":true,"collectionRentLamports":"26000000",
  "side":"long","lots":100,"priorLots":0,"entryTicks":502500,"entryUsd":"50250",
  "legs":[
    {"kind":"takeProfit","triggerUsd":"52000","triggerTicks":520000,"executionUsd":"51870","executionTicks":518700,"toleranceBps":25,"direction":"greater","side":"sell","orderKind":"ioc","reduceOnly":true},
    {"kind":"stopLoss","triggerUsd":"48000","triggerTicks":480000,"executionUsd":"43200","executionTicks":432000,"toleranceBps":1000,"direction":"less","side":"sell","orderKind":"ioc","reduceOnly":true}
  ]
}
~~~

For the short limit, attachment is "parent", subaccountIndex is 0 and entryUsd is "50000". TP buys below 48000 with a 48120 cap. SL buys above 52000 with a 57200 cap. Only requested legs appear. The fee payer covers network fees and any child registration or reallocation in addition to estimated collection rent. The estimate uses the Rise collection layout for 32 slots. Simulation of the whole message checks actual funding on /order.

- Prices allow up to 18 fractional places on the venue tick grid, with tick counts up to 9007199254740991 and signed quote-lot notional limits. Collateral and notional inputs retain six places. Entry slippage applies only to markets. The executable quote and worst permitted entry must leave TP beyond the cap. Both exits must be on the appropriate side of the entry reference and, for active orders, the current mark. Protected market and crossing entries use a fresh marketStatsV2 subscription. The venue timestamp in epoch seconds and local receipt must each be within ten seconds, with mark and batch slots within the 32-slot snapshot window. The legacy market channel cannot supply this evidence. Resting limits use their entered price. Entry limits are one-sided. Favorable fills or later mark changes can cross an exit before activation.
- Markets request full fill and absolute new lots in one transaction. Limits use a single native conditional parent with fill-linked sizing. A paired conditional uses opposite-side reduce-only IOC exits. Rise 0.16.2 rounds sell bounds down and buy bounds up to ticks, widening coarse-grid tolerances. RWA internal pricing may clamp effective bounds. Mark activation does not guarantee an exit or price. Insufficient liquidity or an all-or-none failure can leave exposure. Check both legs after any fill or cancellation.
- Cross lots are shared. An addition to 300 existing lots by 100 requests 100 new protected lots. Individual lots cannot be segregated. Concurrent exposure changes may invalidate this coverage. We reject reductions, flips, percentage exits, legacy exits, unresolved parent orders and overlapping protection on the target market. Existing absolute exits must fit prior exposure. Use ordinary reduce-only to close. For existing positions keep using the position-conditional-order flow with refreshed size.
- Fees above cover entry only. Conditional fills settle pending through Flight. The API never signs or submits these order messages.

### Reconciliation

Use step 6 with the original signature. Treat missing protection data as unknown. Confirmation is independent. A matching confirmed message can yield protection.status "submitted". On expiration, wallet and exact compiled message still identify an archived protected draft even if a newer order reserves the wallet. Continue polling with the original signature. The journal retains protected drafts across restarts without automatic pruning. On finalization the journal retains the plan and prior IDs keyed by wallet and signature. Readback requires a new conditional sequence in the execution slot on the correct trader collection and asset, a unique successful transaction touching that PDA in that slot, matching terms, consistent net exposure, linked order where applicable and recent V1 plus decoded collection. V1 alone cannot attribute a conditional to an entry. A partial readback can look like

~~~json
{"confirmation":"finalized","pending":null,"protection":{"status":"confirmed","trader":"<cross>","symbol":"BTC","index":1,"conditionalId":"55","parent":"789","attachment":"partial","lots":40,"legs":[{"kind":"takeProfit","status":"confirmed","lots":40},{"kind":"stopLoss","status":"confirmed","lots":40}]}}
~~~

"resting" has zero fillable lots. "partial" covers only current fillable lots less fills. "detached" requires evidence of full original coverage without a remaining parent. "incomplete" identifies an absent leg on an otherwise verified pair. "absent" requires a previously observed ID missing in a later complete collection. Once observed, parent identity cannot change. If the same conditional later claims another parent, a detach is ambiguous while any claimed parent is open. The journal records each validated collection sequence and update slot independently, even if the signature history, position or parent cannot be reconciled yet. It rejects older collections, cumulative fill regressions and reappearance of absent legs. A failed collection RPC read returns unknown without replacing trusted observations. Repeated disappearance reads are stable. A stale snapshot or an apparent resurrection of a missing conditional cannot restore confirmed coverage. Absence does not establish why the exit disappeared. After partial cancellation remaining lots may be unprotected. On close, flip, execution or cancellation before identification, stale or ambiguous IDs, unavailable history, concurrent exposure changes or missing state, show unknown and refresh. Never assume sibling cancellation. RPC history uses up to 1000 recent collection signatures, so old or truncated history can lose attribution. Collection slot, counters and position sequence semantics still require program validation. Keep the persistent journal across restarts.

### Errors and retry

- HTTP 400 INVALID_INPUT covers malformed decimal strings, percentages, nulls and schema errors. HTTP 422 PRICE_INPUT, OFF_TICK, PRICE_RANGE, EXIT_PRICE or EXIT_MARK require revisiting the entry or exits. BELOW_ONE_LOT, LEVERAGE_TIER, INSUFFICIENT_MARGIN, INSUFFICIENT_ALLOCATION and INSUFFICIENT_DEPTH require a new quote or size.
- HTTP 422 PROTECTION_EXPOSURE, PROTECTION_CONFLICT, NO_FREE_SUBACCOUNT, CONDITIONAL_CAPACITY and INSUFFICIENT_RENT require account review. TRANSACTION_TOO_LARGE, UNEXPECTED_SIGNER or SIMULATION_FAILED_REFRESH return no usable transaction. Never remove a requested exit to retry.
- HTTP 503 MARK_UNAVAILABLE, STALE_SNAPSHOT, CONDITIONAL_ACCOUNT_INVALID, FLIGHT_ATTRIBUTION_UNVERIFIED or PHOENIX_UNAVAILABLE require fresh trusted state. HTTP 409 INTENT_PENDING, REFRESH_PENDING or EXPIRED_BLOCKHASH require reconciliation before a new preview. Never reassemble or resend an expired transaction.
