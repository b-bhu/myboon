# Wallet interaction decisions

[Open the prototype](wallet.mock.html) · [Compare the previous design](wallet.html)

This is the approved interaction reference for the portfolio-first mobile Wallet redesign. The older `wallet.html` documents the previous layout. Existing transaction and recovery rules still apply.

Open `docs/design/wallet.mock.html` directly in a browser from a checkout with `docs/design` and `apps/web/public/wallet-mock` present. No build or server is needed. Start at 390 × 844. Scroll up for Holdings, tap a protocol to expand it, or switch to By asset and tap USDC. Tap the history icon for Activity. Reload to reset the session.

This is a UX study. Quotes and balances are fixtures. No wallet connects, signs or transfers funds. The table separates what we can try now from decisions to make before implementation.

## Swap

| What the user does or sees | In the mock | Decision or test before shipping |
| --- | --- | --- |
| Opens Swap | The portfolio gives way to a contextual price chart. Swap starts at zero and opens without a keyboard | Does the amount remain visible above the native keyboard at large text sizes? |
| Chooses what to spend | Pay opens a searchable list of held tokens with quantities and values | Order by spendable balance. Explain unavailable funds and reserve network fees where applicable. |
| Finds a destination | The Pay / Receive card turns into a scrollable grid of pills. The selected asset comes first. Pay shows held assets and Receive includes the paged sample catalog. The picker covers BStretch, leaving a partial row as a scroll cue. Search stays pinned above the scrolling pills. Focusing search lifts the tray and its action row together with a fixed-height picker and uses the native keyboard on touch devices or a simulated keyboard in the desktop preview. It excludes the opposite asset. Only the circular control between Pay and Receive reverses the pair. Search by name, symbol or full mint. | Use the existing remote search. Test duplicate tickers, identity details, unknown mints, loading, errors and no matches. |
| Changes direction | Reverse is available when both sides are held. Changing the pay asset clears the amount. | Test whether keeping the previous dollar value would be less surprising than clearing it. Never reuse the same raw number across different units. |
| Sizes the swap | Drag BStretch to select a percentage or type the exact amount. Both values roll with BNumber. The balance projections appear after adjustment. | Test small fractions, long numbers, rounding, reduced motion, and whether the available balance should stay visible above 46%. |
| Types an amount | Tap Pay or Enter an amount. BKeypad replaces the navigation rows. Short screens keep a compact price line. Tap the down chevron or handle to dismiss the keypad without leaving Swap. | Test on physical Android devices with system text scaling, different keyboards and navigation insets. |
| Enters a dollar amount | With SOL as Pay, tap the dollar equivalent to switch units. Receive remains an estimate. | Verify exact-output support before allowing Receive entry. |
| Previews a token | Hold and glide across asset pills to inspect sample charts. Release to restore the original chart. | Test competing scroll gestures and slow chart data. |
| Checks the quote | Both amounts stay visible. Tap the rate for the sample fee breakdown. | Dim the last known quote during refresh and disable the hold. Test price impact, no route, expired quotes and unexpected fees. |
| Commits once | BConfirm shares hold and rewind behavior with the component wall. Hold to swap shows the minimum received and fee. Releasing early cancels. No second review screen. | Give people who cannot hold an accessible alternative. Cancel if the quote or account changes during a hold. Wallet approval remains separate. |
| Leaves and returns | The divider collapses without clearing the draft. A completed simulation updates the sample holdings and shows an inline receipt. The pair stays selected. | Test wallet rejection, pending confirmation, reconnect and retry. Prevent accidental duplicate submissions. |

## Portfolio and other actions

Wallet opens on the current Portfolio value and a separate public SOL/USD chart (#1486, #1488). The sample $1,470.28 is the wallet total. The $150.00 and +2.78% belong to one SOL over 1D. Switch to 1W for a falling market, then try 1M, 3M, 1Y and All. Scrub horizontally or use the arrow keys for dated SOL prices. Release or leave the chart to restore the latest close. The eye hides private balances while public prices remain visible. No portfolio performance is inferred. Prices and ranges here are illustrative. The issues specify production intervals, availability and error handling.

Scroll up through holdings to compress the SOL chart into a sparkline, then move the summary into the header. Scrolling is continuous with no automatic stops. Tap the Holdings heading to expand or return. The grouping switch and allocation bar stay pinned while the list scrolls. A tap on the compact balance returns to the overview. Protocol rows reveal up to two entries when space permits. Reduced motion keeps native scrolling without the chart morph.

Both lenses group the same sample values. The asset view splits each Meteora pool into illustrative token amounts, counts collateral cash separately, and groups prediction shares and perp equity under Positions. Each token has its own synchronized sparkline. Tap for combined units and their sources. Wallet actions use spendable units, Phoenix and Polymarket cash offer Move, and Meteora shows each position’s contribution to that token. Both lenses reconcile to the same current total. The chart and percentages do not represent spendable balances.

| Surface | In the mock | Next decision |
| --- | --- | --- |
| Activity | History opens a year of local sample events plus this session’s simulations. Drag the right edge or use arrow keys to choose a month. Search and type filters combine. Expand Move to trace each step. Swap and Move receipts reopen editable drafts requiring a fresh hold. | Reconcile protocol events into one intent. Use actual timestamps, fees and settlement states. The sample timeline is independent of the portfolio chart and resets on reload. |
| Portfolio | Switch between By protocol and By asset. Glide on the allocation bar to preview, tap a segment or protocol row value to pin, and tap again or use × to clear. Highlight only. Keep the current total and SOL series unchanged. | Separate available and committed value. Distinguish incomplete coverage, disconnected accounts and zero balances. |
| Solana | Drag any 24h sparkline to revalue all five current balances at one sample time. Tap for the token chart, balance and available cost basis. Swap, Move and Send inherit the token. Receive selects Solana. | Test a wallet with hundreds of tokens, hidden dust and missing prices. |
| Meteora | Expand six sample positions across three pools. Each card shows a sample position value, pair, tier and current price. The bottom border shows the range and price marker. Status is In range or Out of range. The pool total is in the pair details. On short screens the allocation bar hides while Meteora is expanded. Tap a range for Claim fees, Remove or Close LP. Tap the pair in the tray to inspect the pool. BStretch sizes removals and BConfirm commits a local simulation. Removing 100% leaves the position open. Unclaimed fees enter the demo balance only on claim or closure. | Resolve amounts and fees per position before enabling live actions. Do not use a pool total as a position quote. |
| Polymarket | Six sample positions show marked value, outcome price at the end of the fill, white entry tick and return. Hold and glide for sample history. Tap for potential payout and a separate mock sell bid. Move uses available pUSD. Collection credits a settled winner once. | Confirm live quote depth, fees, market resolution and the trading wallet before enabling transactions. |
| Phoenix | Available USDC and six perpetual positions show direction, leverage, mark, unrealized P&L and TP/SL prices. The dot shows mark between triggers in ascending price order. With fewer than two triggers, the dot is centered and the missing side stays muted. Tap to edit triggers or simulate a partial or full close at mark. | Live Wallet routes closes to the market. Confirm execution, fees and collateral updates before bringing close into the tray. |
| Move | Choose a place and currency together. Polymarket uses pUSD. Phoenix and Pacifica use USDC. Solana offers held tokens as sources and USDC or SOL as destinations. Polygon USDC is a bridge concept outside the existing planner. Amounts use fixture prices without fees. | Show required approvals, fees and where funds landed if a later step fails. |
| Send | Shared asset pills and BStretch, Solana recipient with clipboard paste, and BConfirm | Validate recipient, network and fee coverage. Make long addresses inspectable before commitment. |
| Receive | Direct Solana and EVM tabs with matching sample QR codes and address copy | Verify the receiving account and network before using live addresses. |

## First review pass

1. Enter 50 USDC. Drag to 100%, type 75, then switch Receive to JUP. Check that typing and dragging never disagree.
2. Search for D2999, then try a nonsense query. Confirm the selected pair survives closing the search.
3. Start holding, release early, then complete a hold. Check the simulated result and activity history.
4. Expand Meteora and check all six ranges are visible, including the two SOL / USDC ranges. Open Solana and start a swap from a specific token.
5. Collapse the panel mid-draft, check another holding, and return to Swap.
