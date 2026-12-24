# Phoenix mobile Trade verification · #1508

The intercepted flow reached a changed final build, required renewed consent, signed once, sent once and reconciled the original signature after reopening. The client keeps fill and protection unverified when only finalization is returned. Native device behavior and program execution remain unverified. #1507 gates rollout.

[Application commit 107d2ddd](https://github.com/b-bhu/myboon/commit/107d2dddf459553c9cf5200b42d87d8d3f67bcab) on 6716658a. The next commit adds only evidence. [Independent cases](https://github.com/b-bhu/myboon/issues/1508#issuecomment-8018846213) · [Designer notes](https://github.com/b-bhu/myboon/issues/1508#issuecomment-8018901605) · [Mock reference](reference/README.md).

## Second review fixes since 4cdb3a68

- T11 and T28. A $500 cross order with $1,250 available loses backing down to $0.01 before signing or during wallet approval. Neither path dispatches. Tests also bracket $50.225 required at 10x and interpolate a lower cap after adding 50 resting lots. The client uses the available tier boundaries, maximum entry value and maker/taker plus Flight reserve. A resting build does not echo the precise book top, and feeds can omit tier boundaries. In those cases the local calculation is a floor using known prices and maximum leverage. The server checks the full requirement and the client also invalidates consent on any change in available cross margin or resting size.
- T28 and T37. Head 810 to 855 while signing or persisting the receipt leaves the draft and both 4% exits intact with no new receipt. On final validation failure the storage adapter restores prior history. An ambiguous dispatch still retains its original signature.
- T41. A successful slot 800 read followed by STALE_SNAPSHOT on preview now hides the previous 40/100 confirmation and usable margin.
- Enlarged type with 24/30 insets. The renderer checks that Done is in bounds after 40 digits at [320](rendered/320-oversized.png) and [390](rendered/390-oversized.png). It checks label widths, descending price order, separation and clearance above volume for 4% exits on [long 320](rendered/320-large-levels.png), [long 390](rendered/390-large-levels.png), [short 320](rendered/320-large-short-levels.png) and [short 390](rendered/390-large-short-levels.png).

From apps/hybrid-expo the builder ran pnpm test:markets (301 passed), pnpm test:charts (83 passed), pnpm exec tsc --noEmit --pretty false, pnpm exec eslint features/perps/trade features/perps/phoenix.api.ts scripts/phoenix-trade.cjs and node scripts/phoenix-trade.cjs. The browser used intercepted fixtures and simulated large text. Native and venue verification remain open.

## PR 1509 revision after independent review

The independent review of 13c37aff flagged four failures and eight partially verified cases. This revision addresses the four failures, the five design findings and the three additional contract issues (the oversized amount finding overlapped T44). These are builder retests, pending independent reevaluation. The original matrix below describes the first submission. The linked implementation images and traces are refreshed.

- T28. A changed build must pass live head, account, reservation, expiry and exposure checks at signing and before sending. The protected review window runs for ten seconds from the order request. The tests move head 810 to 855 before consent and during signing, clear the reservation, and change a closing cross order into a potential opening order. They assert no stale send and no wallet call when stale before signing.
- T41. Failed and regressing account reads on repricing remove available funds and replace prior coverage with uncertainty. Both variants run after a verified 40/100 detached read.
- T02. The header and ticket share market state. The renderer switches 10× to isolated-only 3× and checks Cross is disabled. [320](rendered/320-cap.png) · [390](rendered/390-cap.png).
- T44. With 150,000 available, 12345.123456 USDC and 5×, the renderer checks separate non-overlapping rows and eligible confirmation. [320](rendered/320-large-review.png) · [390](rendered/390-large-review.png). Invalid long drafts also stack. [320](rendered/320-oversized.png) · [390](rendered/390-oversized.png).
- T31 and T43. Both fee figures now appear next to the renewed confirmation actions. The renderer checks the fee row and heading are in view before scrolling, then uses the accessible alternative. [320](rendered/320-review.png) · [390](rendered/390-review.png). Secondary risk, payer and routing details expand inline. Essential size, fees, exposure and limitations stay visible. The hold repeats side, market, lots and price terms.
- T06 and T19. Done and the active value sit beside the keypad. Dismissal scrolls toward the edited row. Large level tags use staggered positions and retain exact guides. The original check covered the entry and 1% TP. Updated captures use both exits at 4%. [320](rendered/320-large-levels.png) · [390](rendered/390-large-levels.png).
- T09. Isolated sizing uses the smaller of withdrawable USDC and trading margin. Cross uses trading margin alone. Tests cover 900 versus 1,250 and missing withdrawable collateral.
- T40. Confirmed and incomplete detached protection can retain 40 of 100 lots after exits. Tests preserve per-leg status and reject out-of-range lots.
- T37. Receipt history retains distinct signatures under the wallet and market key. Tests migrate a single legacy record, store another attempt, select the first signature and verify isolation. Storage does not prune prior receipts.

From apps/hybrid-expo the revision ran pnpm test:markets (300 passed), pnpm exec tsc --noEmit --pretty false, pnpm exec eslint features/perps/trade features/perps/PhoenixMarketDetailScreen.tsx scripts/phoenix-trade.cjs and node scripts/phoenix-trade.cjs. Both widths use simulated signing, transport and accessibility settings. No native or live validation.

## Replay

Run from apps/hybrid-expo after installing the workspace with pnpm. Node 24.20.0, pnpm 10.28.0, Windows Chrome. No emulator, live wallet, live orders, actual account access, or funds. No deployment.

~~~sh
pnpm exec tsx --test features/perps/trade/trade.test.ts
pnpm test:markets
pnpm test:charts
pnpm test:swap
pnpm exec tsx --test components/ui/HoldToConfirm.test.tsx components/ui/StretchSlider.test.tsx components/ui/AmountInput.test.tsx
pnpm exec tsc --noEmit --pretty false
pnpm exec eslint features/perps/trade features/perps/PhoenixTrade.tsx features/perps/PhoenixPriceChart.tsx features/perps/PhoenixMarketDetailScreen.tsx features/perps/phoenix.api.ts components/ui/HoldToConfirm/index.tsx components/ui/StretchSlider/index.tsx features/charts/market-chart.tsx features/charts/market-chart.types.ts features/charts/market-chart.geometry.ts
pnpm exec eslint scripts/phoenix-trade.cjs
node scripts/phoenix-trade.cjs
~~~

On the first submission eight trade tests passed. Markets passed 297 including those eight, charts 83, Swap 33, shared controls 12. TypeScript and targeted ESLint returned zero without diagnostics. Both renderer runs returned OK. The market suite initially flagged a changed readiness expression. The final version preserves its existing readiness and connection gate plus focus and sign-only capability. The first render exposed a truncated narrow price tag, floating-point tails on estimated fees and a web-only focus error. The final captures include those corrections.

[Fixture](../../../../../apps/hybrid-expo/features/perps/trade/fixture.ts) and [tests](../../../../../apps/hybrid-expo/features/perps/trade/trade.test.ts) model [main](https://github.com/b-bhu/myboon/blob/6716658a/packages/api/src/phoenix/README.md) and [protected](https://github.com/b-bhu/myboon/blob/b5c068d2/packages/api/src/phoenix/README.md) response shapes. The protected trader and collection addresses for fixture A and child 1 were independently checked with Rise 0.16.2 getPhoenixTraderAddress and getPhoenixConditionalOrdersAddress. The fixture v0 message uses an inert zero-lamport instruction and dummy signature bytes. It exercises wire preservation, not Phoenix instruction simulation. The tests use delayed promises and local timers.

[Renderer](../../../../../apps/hybrid-expo/scripts/phoenix-trade.cjs) mounts the detail screen, global chart, controls and trade session on React Native Web. It intercepts fetchWithTimeout and stubs the wallet, RPC, catalog transport, live subscription, image, navigation, focus, storage, haptics and animation bindings. Browser network routes are blocked. [320 trace](rendered/320.json) · [390 trace](rendered/390.json). Each array records the account reads, POST bodies with authority A, inert wallet and send calls, signature lookups and before/after drag labels. No signed payloads are saved.

## Visual comparison

The empty sheet starts near y414 at 390 and y232 at 320, compared with y416 and y232 in the reference. The 52 px header and 56 px toolbar stay above a chart that shrinks to 124 px before scrolling. Both widths show the full pair of side buttons, two smaller pairs, price, target, gold slider and exits. Actual preview terms and the accessible confirmation alternative extend the populated sheet below the fold. Scroll for the hold. The arrows, existing chart style, 10× cap and slider position differ from the 40× demo. The supplied bid and ask are fixture-only. With current production market metadata the fallback is a tick-aligned indicative mark or blank. No depth levels are supplied by either V2 response, so the ruler labels depth unavailable. Market inspection distinguishes reference and bound. The final review and result have no matching mock. Large captures simulate 21 px browser text, fontScale 1.6 and top/bottom insets of 24/30 px.

| State | Implementation 390 | Implementation 320 | Mock |
|---|---|---|---|
| empty | [390](rendered/390-empty.png) | [320](rendered/320-empty.png) | [390](reference/390-empty.png) · [320](reference/320-empty.png) |
| long | [390](rendered/390-long.png) | [320](rendered/320-long.png) | [390](reference/390-long.png) · [320](reference/320-long.png) |
| long-bottom | [390](rendered/390-long-bottom.png) | [320](rendered/320-long-bottom.png) | [320](reference/320-long-bottom.png) |
| short | [390](rendered/390-short.png) | [320](rendered/320-short.png) | [390](reference/390-short.png) · [320](reference/320-short.png) |
| cross | [390](rendered/390-cross.png) | [320](rendered/320-cross.png) | — |
| limit | [390](rendered/390-limit.png) | [320](rendered/320-limit.png) | [390](reference/390-limit.png) · [320](reference/320-limit.png) |
| inspect | [390](rendered/390-inspect.png) | [320](rendered/320-inspect.png) | [390](reference/390-inspect.png) · [320](reference/320-inspect.png) |
| keypad | [390](rendered/390-keypad.png) | [320](rendered/320-keypad.png) | [390](reference/390-keypad.png) · [320](reference/320-keypad.png) |
| exits | [390](rendered/390-exits.png) | [320](rendered/320-exits.png) | [390](reference/390-exits.png) · [320](reference/320-exits.png) |
| summary | [390](rendered/390-summary.png) | [320](rendered/320-summary.png) | [390](reference/390-summary.png) · [320](reference/320-summary.png) |
| drag | [390](rendered/390-drag.png) | [320](rendered/320-drag.png) | — |
| drag-fields | [390](rendered/390-drag-fields.png) | [320](rendered/320-drag-fields.png) | — |
| review-top | [390](rendered/390-review-top.png) | [320](rendered/320-review-top.png) | — |
| review | [390](rendered/390-review.png) | [320](rendered/320-review.png) | — |
| result | [390](rendered/390-result.png) | [320](rendered/320-result.png) | — |
| large | [390](rendered/390-large.png) | [320](rendered/320-large.png) | — |

## First submission QA observations

Pass means the listed fixture assertions or rendered observations succeeded. Partial identifies variants outside the executed coverage. Static means code inspection only. Native touch, device screen readers and venue behavior are outside all pass claims.

| ID | Result | Evidence and limits |
|---|---|---|
| T01 | Partial | Both browser runs switch to 4h line, open Trade, check hidden Feed, switch the ticket to candles, dismiss and find 4h line and Feed again. Selected story, exact historical pan and native focus return unrun. |
| T02 | Pass | Empty captures show default Long, Limit, Isolated, 5× and disabled hold. Draft tests cap at 3× and refuse isolated-only Cross. |
| T03 | Partial | Existing external-only gate source test passed. Attempt token invalidation inspected. Canceled and late connection callbacks and preparing devices unrun. |
| T04 | Partial | Static tradeable gate and status refresh close the ticket on a halt. Live halt and resume while holding unrun. |
| T05 | Partial | Tests reject wrong authority, restricted, activation required, unregistered, unknown, missing margin, zero funds and pending. Recovery after pending clears and offline read tested. Wallet navigation unrun. |
| T06 | Partial | Both widths enter amounts, duplicate decimal, erase twice, switch TP to SL and dismiss. Shared controls tested separately. Long erase and hardware Back within the ticket unrun. |
| T07 | Pass | Draft tests reject empty, zero, negative, exponent, duplicate decimal, trailing decimal, seven fractional digits and overflow. Six decimals accepted. Custom pad has no paste path. |
| T08 | Partial | 1×, 5×, 10× target and isolated request assertions. Shared slider tests pass. Native adjustable action and direct leverage keypad unrun. |
| T09 | Pass | Cross capture and trace show explicit 500 USD without leverage or isolated funding, then isolated 100 USDC. Null liquidation stays unavailable. |
| T10 | Pass | Tests cover target 503 at 50,000, executable 100 lots, 4.99 rejection, 5 one-lot boundary and stricter minimum. |
| T11 | Partial | Mock tier and collateral errors block a build. Backend tier interpolation, resting exposure and fee reserve calculations unrun. |
| T12 | Pass | Net effect tests for ±300, ±100, ±40 and same-direction additions, malformed exposure refusal. Cross capture exercises opening from zero. |
| T13 | Partial | Passive bid and ask in both captures. Missing data test gives blank. Independent side draft fields inspected. Distinct manually edited side round trip unrun. |
| T14 | Partial | Exact step up and down plus one entry drag at each width, off-tick refusal in tests. Ruler pan and exact typed limit sequence unrun. |
| T15 | Partial | Market read-only inspection, reference 50,000 and max 50,250, passive limit may rest. Backend settlement mapping inspected. Both crossing edges unrun. |
| T16 | Pass | Eight combinations checked for exact intent shape. Both traces show matching protected preview and order. Legacy sending throws in fixture if called. |
| T17 | Pass | All four leg subsets on L and S in tests. Browser collapse retains both. |
| T18 | Partial | Both sides 4% conversion, reverse percent and fractional tick rounding checked. Repeated toggles and changed reference interaction unrun. |
| T19 | Partial | Both widths drag entry, TP and SL. Compare drag and drag-fields. Dragging through entry and subsequent manual removal unrun. |
| T20 | Partial | Blank leg omission, zero, entry-equal, wrong side, off-grid and long TP at bound blocked. Fresh mark check belongs to backend. Side change with retained invalid exits unrun. |
| T21 | Partial | Mock unsupported preview cannot build and retains requested TP. Ordinary terms tested separately. Same-session intentional removal against main unrun. |
| T22 | Pass | Validator mutates status, identity, account, direction, closing side, trigger, attachment, asset, quantity, leg count and order flags. Session separately rejects missing preview and missing built protection. |
| T23 | Pass | Review images show L with full-fill request, child, 100 lots, 52,000/51,870 and 48,000/43,200, rent 26,000,000 and pending conditional fees. |
| T24 | Partial | S tests check buy caps 48,120 and 57,200. Parent attachment and risk text inspected. Coarse-grid and RWA venue behavior unrun. |
| T25 | Partial | Addition to 300 targets 100 and discloses shared exposure. Mock conflict and exposure errors block. Individual overlap and unresolved-parent variants unrun. |
| T26 | Partial | Fresh child, payer, entry estimate, Flight, projected risk and null cross liquidation covered. Reusable child and mixed settlement unrun. |
| T27 | Partial | Delayed 100 response loses to 200. Generation and teardown guards inspected. Full permutation of edit, symbol and wallet races unrun. |
| T28 | Partial | Stale slot, stale mark error, insufficient depth and timeout block. Timed preview expiry and stale live feed transport unrun. |
| T29 | Partial | 120 ms press and wait beyond hold duration produced zero builds at both widths. Shared hold suite covers cancellation. Near-threshold release on device unrun. |
| T30 | Pass | Session duplicate calls yield one build, one wallet and one send. Unchanged review waits for presentation callback. Browser covers changed path. |
| T31 | Partial | Browser fee change and session risk change wait for second consent to same build. Expired transaction refused. Changed child and manual decline unrun. |
| T32 | Pass | Signer spy compares serialized message including original blockhash. No registration endpoint or reconstruction. |
| T33 | Pass | Invalid base64, truncated, noncanonical, legacy, wrong payer, extra signer and wrong metadata rejected. |
| T34 | Partial | Simulation failure, pending lock and reopen tested. Order transport timeout unrun. |
| T35 | Partial | Rejected signer and unsigned expired but still pending reservation tested separately. No new consent until clear. Final cancel interaction unrun. |
| T36 | Partial | Stopping session during delayed build causes account read without signing. A to B and symbol switch in browser unrun. |
| T37 | Pass | Saved signature precedes ambiguous send, survives recreated session and is queried with pending present. Browser reopens after successful send. Storage is simulated. |
| T38 | Partial | Finalized with no fill inference captured. Transaction phases and failure mapping inspected. Confirmed failure sequence unrun. |
| T39 | Pass | Tests distinguish submitted, missing, unknown, incomplete with absent SL and absent. Result capture shows missing even on finalization. |
| T40 | Partial | Parent 789 and conditional 55 fixtures render resting 0, partial 40 and detached 100. Partial cancellation with subsequent unknown inspected, no venue execution. |
| T41 | Pass | Delayed confirmed read cannot supersede newer absence. Older slot and offline failure report unknown. Historical attribution remains server-owned. |
| T42 | Pass | Empty, long, short and scrolled views compared at both sizes. Production review adds scrolling. |
| T43 | Partial | Both sizes captured for every fold and final review, chart drags asserted. Native scroll arbitration and physical keyboard unrun. |
| T44 | Partial | Large text and inset simulation captured. At 320 the sheet scrolls, Back and Close remain in header. Extreme symbol, balance and error lengths unrun. |
| T45 | Partial | Browser queries check names, Feed visibility, chart mode, controls and disabled confirmation path. Native traversal, speech and contrast audit unrun. |
| T46 | Partial | Tick alternatives, typed exits and two-step accessible confirmation executed with reduced-motion adapter. Physical accessibility slider actions unrun. |
| T47 | Partial | Reopen, Feed and chart controls checked. Other chart consumers receive no overlays by default. Discovery return and specific Feed marker restore unrun. |
| T48 | Partial | Swap, shared controls, chart and market suites passed. Legacy execution and other venue endpoints unchanged by inspection. Full comparative wallet replay unrun. |
