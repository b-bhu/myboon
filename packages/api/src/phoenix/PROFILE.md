# Profile reads

Both endpoints are GETs under `/perps/phoenix/v2/accounts/:authority`. Use a base58 Solana address. Responses carry `Cache-Control: private, no-store`. All dates are UTC Unix milliseconds. Amounts are decimal strings. Signed USD impacts and chart amounts round once to six places, half away from zero. Arithmetic uses fixed-point integers with 18 decimal places after Rise parses the response. Upstream JSON numbers are limited by the SDK's double precision. Quantities, prices and gross notional retain their decimal scale without trailing zeros.

## /performance?period=1M

Use `1D`, `1W`, `1M` (default), `3M` or `All`. The first four request the preceding 1, 7, 30 or 90 UTC days. Read `requested` and `effective` as {start,end}. All has a null requested start. The chart is authority-wide. Continue reading current equity from the existing account route.

The [user series](https://docs.phoenix.trade/api/trader/get-user-pnl) accepts milliseconds. Bucket start and end arrive in seconds. The inclusive final second becomes an exclusive millisecond boundary by adding one second before conversion. The API converts them, removes open/future buckets, orders by end and discards conflicting observations at the same end. A later conflict does not invalidate a verified opening. An open bucket without closed observations yields partial coverage with `no_closed_observations`. Gaps stay visible through the timestamps and coverage reasons. `asOf` is the latest closed observation in the result. Use each point's timestamp for scrubbing.

- Rolling reads target 300 points with no lookback when inception falls inside the period. Older accounts use a lookback of at least two hours or one thirtieth of the period. Auto resolution may return a different count. `preceding` uses the last observation ending at or before the requested start. A predecessor within one interval is normal alignment. Older baselines and stale ends are flagged.
- `inception` requires exhausted collateral and trade reads, an initial external deposit from zero within the requested period before the first bucket closes, and no earlier observed fill or earlier collateral in other portfolios. This assumes complete authority collateral history. The synthetic zero at that bucket's start retains the first gain. Empty windows never establish inception.
- Otherwise `first_available` rebases at the first observation and flags incomplete coverage. With only one unanchored observation there is no measurable return interval, so points are empty and summary is null. `none` means no observations. Empty requires exhausted empty collateral, trades and funding and no chart uncertainty. Other missing windows are partial.
- All walks backward in windows of at most 365 days, including silent windows. Each requests at most 1,440 points. A full page resumes from the latest end to recover an oldest-first tail. Stop at established funding inception or 12 P&L calls. `window_limit` and `stalled_window` mean the span may be incomplete.
- Each point subtracts opening values from cumulative realized P&L, the unrealized mark, funding and both cumulative costs. Add both P&L changes and signed funding. Subtract maker, taker and verified additional Flight costs. Negative cost is a rebate. The subtotal excludes cash flows, collateral value changes and separate fill realizations. Summary repeats the last point. Charges at time t belong to [bucket start, bucket end), once across all windows.

Successful partial example from the synthetic scrub ledger, with the points array omitted for space. A known subtotal remains useful while the authority-wide Flight scope is incomplete.

```json
{
  "scope":"authority","period":"1D","timeUnit":"unix_ms",
  "requested":{"start":1767226020000,"end":1767312420000},
  "effective":{"start":1767225600000,"end":1767312000000},
  "asOf":1767312000000,"baseline":"preceding",
  "coverage":{"status":"partial","reasons":["bucket_gap_or_overlap"],
    "flight":{"scope":"portfolio_0","reasons":["portfolio_0_only"]}},
  "summary":{"timestamp":1767312000000,"realizedChangeUsd":"10.000000","unrealizedChangeUsd":"-4.000000",
    "fundingUsd":"-1.000000","makerCostUsd":"-0.200000","takerCostUsd":"0.500000",
    "verifiedAdditionalFlightCostUsd":"0.100000","pnlUsd":"4.600000"}
}
```

With missing transaction evidence, the last two values become null and `"4.700000"` respectively, with `unverified_execution`. An empty result has these fields.

```json
{"baseline":"none","effective":{"start":null,"end":null},"asOf":null,"points":[],"summary":null,
 "coverage":{"status":"empty","reasons":[],"flight":{"scope":"portfolio_0","reasons":[]}}}
```

## /history?limit=30&symbol=BTC&cursor=…

Omit cursor for the first page. Limit defaults to 30 and accepts integers 1 through 100. Symbol uses the venue's 1–24 alphanumeric convention, case insensitive with optional -PERP, without checking today's listing. Filtering includes only matching executions, fees and funding. Unfiltered history also includes external cash flows. Scope is portfolio 0, including cross and every isolated child. Each row has id, timestamp, type, traderPdaIndex, subaccountIndex and signed impactUsd. Negative impacts are debits.

| Type | Row fields and units |
| --- | --- |
| fill | symbol, nullable signature, liquidity, side (buy/sell), action (open/increase/reduce/close/flip), from and to (long/short/null), positive quantity in base units, priceUsd and grossUsd. Only realized P&L contributes to impact. |
| trading_fee | fillId links the execution row. Includes its symbol, signature and liquidity. Negate the signed reported fee and omit zero. |
| funding | symbol and signed payment. Child, timestamp, position, rate and payment distinguish unsigned source events. Exact identical records cannot be distinguished from an overlap. |
| deposit, withdrawal | asset, assetIndex, nullable signature, signed nativeAmount, separate excessNative and amount scaled by the collateral registry. Missing scale gives null amount. Absent historical valueUsd gives null impact. No repricing. |
| flight_fee | signature, groupId, fillIds, symbols and scope. A shared cost has null symbol and scope shared. It appears in each matching view at the full group amount. Deduplicate by groupId across views and exclude shared costs from market-specific totals. A single-market group has scope market and its symbol. |

The [HTTP trade contract](https://github.com/Ellipsis-Labs/rise-public/blob/rise-ts-v0.16.2/rust/types/src/trades.rs) already expresses signed base lots as human-readable decimals and realized P&L in USD. The [position contract](https://github.com/Ellipsis-Labs/rise-public/blob/rise-ts-v0.16.2/ts/src/api/positions/types.ts) defines price, fee and funding signs. The tests encode a raw 150-lot sale at 100 lots per base as -1.5 HTTP units, with 30 million quote lots at 6 decimals giving $30 gross and $20 price. Malformed or inconsistent sizes fail the read. [Collateral V2](https://github.com/Ellipsis-Labs/rise-public/blob/rise-ts-v0.16.2/ts/src/api/collateral/types.ts) instead supplies native integers.

A complete filtered page can contain just funding.

```json
{"scope":"portfolio_0","timeUnit":"unix_ms","symbol":"ETH","nextCursor":null,
 "coverage":{"status":"complete","reasons":[],"flight":{"scope":"portfolio_0","reasons":[]}},
 "rows":[{"id":"funding:0:0:1767311999999:ETH:long:1:0.50:0.1","timestamp":1767311999999,
 "type":"funding","symbol":"ETH","traderPdaIndex":0,"subaccountIndex":0,"impactUsd":"0.500000"}]}
```

Empty and partial excerpts follow.

```json
{"rows":[],"nextCursor":null,"coverage":{"status":"empty","reasons":[],"flight":{"scope":"portfolio_0","reasons":[]}}}
```

```json
{"coverage":{"status":"partial","reasons":["unpriced_cash_flow"],"flight":{"scope":"portfolio_0","reasons":[]}}}
```

The server merges descending UTC times then ascending row IDs, retaining partial timestamp groups across source pages. Rise trades use pdaIndex 0, funding sends traderPdaIndex 0, and user collateral is filtered locally. A fill uses fillId or account and slot/instruction/event coordinates. Each response can advance up to 16 rounds of up to three sources at 100 records each, plus one asset registry read. A page can be empty with a continuation when excluded records exceed this bound. At the transaction lookup cap, history reports `rpc_limit` and saves unfinished executions and their evidence for the next request. It releases only rows that precede any possible outstanding fee, including within a timestamp tie. Only null nextCursor means exhaustion. Pass the opaque token unchanged with the same authority and symbol. Tokens reference immutable, process-local snapshots for 15 minutes, up to 512 tokens per router. Use sticky routing. Eviction, expiry and restarts require refreshing from the first page.

## Fee coverage and errors

Both routes use the same [Flight settlement](https://docs.phoenix.trade/builder-codes) rules. Performance and filtered history can read four supplementary pages each of trades and collateral. Empty-account checks can read four funding pages. Each request checks at most eight distinct finalized transactions. SDK HTTP retry behavior applies. A verified direct fee requires a successful matching signature and slot, a supported taker placement through the configured builder proxy, matching trader and destination PDAs, a Phoenix placement followed by a direct transfer under that instruction, and a unique signed USDC transfer matching account, transaction coordinates, time and decoded amount. Both the fill and collateral sources must finish the timestamp before attribution. A truncated or failed read leaves the unresolved tie and all older times unverified. Ordinary sweeps and later claims are excluded.

The verified amount is a subtotal. Zero at baseline is defined. Elsewhere zero requires positive evidence of a direct Phoenix placement without a proxy for observed taker activity. Null means unknown. An unresolved execution affects cumulative fee certainty from that execution onward. Earlier verified zeros remain visible. Portfolio 0 evidence can cover the authority only when the complete collateral ledger establishes activity exclusively in that portfolio. The mobile profile omits the performance chart. Unsupported proxies, missing signatures, pending maker and conditional charges remain uncertain. Report exchange fees once and never add an estimated pending fee. Evidence limits or failures preserve verified charges and report reasons under coverage.flight. Live settlement and provider-specific instruction indexing remain unverified.

Both routes reject bad parameters or mismatched tokens with HTTP 400 `{"code":"INVALID_INPUT"}`. Core source errors, malformed records and stalled upstream cursors return HTTP 503 `{"status":"unavailable","code":"PHOENIX_UNAVAILABLE"}`. Retry with the last successful cursor. A failed attempt does not consume it. Refresh partial results for new evidence.

See [the offline route tests](./profile.test.ts) for synthetic examples keyed to the independent QA case numbers.
