# Public Phoenix discovery v1

`GET /perps/phoenix/discovery` returns one JSON document for Markets, Movers and Saved. It requires no authorization, wallet, builder credentials or journal. The response uses `Cache-Control: no-store` because the server enforces age limits on every read. The older symbol, list, status and candle contracts are unchanged.

## Example

Synthetic rows for a warmed comparison and a new listing. All clocks are UTC epoch milliseconds.

```json
{
  "catalogAsOfMs": 1797943040000,
  "catalogFreshness": "fresh",
  "comparisonAsOfMs": 1797943020000,
  "seriesStepMs": 3600000,
  "markets": [
    {
      "marketId": "phoenix:sample-A",
      "venueSymbol": "kBONK",
      "symbol": "KBONK-PERP",
      "displaySymbol": "kBONK",
      "name": "Bonk",
      "assetClass": "crypto",
      "iconPath": "/tokens/icon/bonk",
      "marketStatus": "active",
      "isolatedOnly": false,
      "maxLeverage": 20,
      "statsAsOfMs": 1797943060000,
      "statsFreshness": "fresh",
      "latestMark": 112,
      "openInterestUsd": 5600,
      "funding8hPct": 0.008,
      "markSeries": [100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,110],
      "windows": {
        "6h": {"changePct":10,"volumeUsd":360,"coverage":"complete"},
        "12h": {"changePct":10,"volumeUsd":720,"coverage":"complete"},
        "24h": {"changePct":10,"volumeUsd":1440,"coverage":"complete"}
      }
    },
    {
      "marketId": "phoenix:sample-B",
      "venueSymbol": "USDJPY",
      "symbol": "USDJPY-PERP",
      "displaySymbol": "USD/JPY",
      "name": "Yen",
      "assetClass": "fx",
      "iconPath": null,
      "marketStatus": "active",
      "isolatedOnly": null,
      "maxLeverage": null,
      "statsAsOfMs": null,
      "statsFreshness": "missing",
      "latestMark": null,
      "openInterestUsd": null,
      "funding8hPct": null,
      "markSeries": [null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null],
      "windows": {
        "6h": {"changePct":null,"volumeUsd":null,"coverage":"missing"},
        "12h": {"changePct":null,"volumeUsd":null,"coverage":"missing"},
        "24h": {"changePct":null,"volumeUsd":null,"coverage":"missing"}
      }
    }
  ]
}
```

## Consumer rules

- Use `marketId` for saved identities. It contains the Phoenix market public key. Use `symbol` for app routing and preserve `venueSymbol` for native requests. Fold case and punctuation for search. If two tickers normalize to the same key, keep both listings and withhold the ambiguous data. Use the venue name, falling back to display symbol when absent. Classes are crypto, stocks, commodities, fx and unknown. Include unknown in All.
- `maxLeverage` is the highest published multiplier. Status and isolated-only come from the catalog. A null restriction is unknown. Prefer the app token icon, then a same-origin proxy for the catalog's hashed phoenixcdn.trade logo. A null or failed icon uses the letter fallback.
- Price is the latest mark in USD. OI is batch base units times that same mark in USD. Funding is the batch eight-hour forecast in **percentage points**. For example, 0.008 displays as 0.008%. Neither funding nor OI changes with the selected window.
- Default to 24h. Sort Markets and local Saved by selected-window USD quote volume descending. Sort Movers by absolute change, retaining the sign. Put nulls last for any sort. Exclude unavailable changes from Movers and directional filters. Gainers are positive and Losers negative. Positive minimum volume is inclusive and excludes missing volume. Zero is real.
- `comparisonAsOfMs` is T, the UTC minute floor when the shared ranking refresh began. A mark at a boundary is the close of the preceding minute. Point i of 25 is at T minus (24 − i) × seriesStepMs. Use the last 7/13/25 marks. The last point may differ from Price. Change is 100 × (end / start − 1). A missing or nonpositive boundary nulls change. Quote volume sums the 360/720/1,440 native minutes starting in [T−W,T). A missing or invalid contribution nulls that volume. Rows carrying externalSource are discarded before deduplication. A native duplicate contributes once. Conflicting values invalidate only the disputed field. Missing interior sampled marks leave independently valid change and volume intact.
- Coverage is complete when both metrics and all sampled marks exist, missing when none exist, otherwise partial. During warmup and after expiry T is null, windows have missing coverage, and the series contains 25 nulls. Without a usable catalog the API returns HTTP 503, `Retry-After: 5` and `{"code":"PHOENIX_CATALOG_UNAVAILABLE","retryable":true}`.

## Operations

One active API process must own these routes. Route discovery and its icon subpath to a single dedicated upstream pool with one active process and passive failover. Each process has an independent in-memory cache and starts its own scheduler on first demand. Do not distribute these reads across all API replicas. There is no distributed lock or durable cache. A restart starts cold. A catalog observed after startup changes membership atomically. For replacements, new listings and resolved ticker collisions, discard earlier data through the first observed listing boundary. Honor a later explicit listedAtMs. The public catalog sampled did not expose a listing timestamp. On cold start the API relies on native Phoenix history for that listing and cannot detect a ticker reuse that occurred entirely offline.

Configuration uses positive integer milliseconds. Prefix the following settings with `PHOENIX_DISCOVERY_`.

| Setting | Default | Effect |
| --- | ---: | --- |
| REFRESH_MS | 120000 | Ranking start interval |
| COMPARISON_MAX_MS | 300000 | Maximum age from T |
| STATS_FRESH_MS | 30000 | Fresh through this age from batch timestamp_ms |
| STATS_MAX_MS | 120000 | Stale through this age, then missing |
| CATALOG_FRESH_MS | 300000 | Fresh through this age from successful local receipt, also catalog refresh interval |
| CATALOG_MAX_MS | 1800000 | Stale through this age, then unavailable |

A cold read joins catalog and batch requests. The catalog has no wall-clock observation timestamp, so catalogAsOfMs records successful receipt. Refresh the latest batch every 15 s or sooner if the fresh threshold is shorter. Absent rows or unusable fields stay null. Fetch failures never update timestamps. A 1 s scheduler also checks due jobs. At most one catalog, one batch and one sweep are active. History uses four workers, one start per 400 ms (2.5/s) and one initial native request per eligible listing per cycle. One request spans 1,441 minutes, with room for an inclusive endpoint, and explicitly disables external candles. Keep the previous unexpired comparison while building. Publish a single T atomically, with gaps for failed listings. A completely unusable refresh retains the previous snapshot only until expiry.

The catalog and batch cap is 256 entries each. Retain only current metadata, latest batch, one published and one building comparison of 25 marks and three windows per listing. Each active worker accepts up to 3,000 returned candles and indexes at most 1,441 before discarding raw data. There is no cache keyed by cutoff. Stream approved logos using browser/CDN caching. Network timeout is PHOENIX_REQUEST_TIMEOUT_MS (10 s default). A 429 or Retry-After pauses new upstream work across jobs. Honor delta seconds and HTTP dates. Failed jobs retry with exponential backoff from 1 s to 60 s plus up to 25% jitter. Any throttle during a sweep cancels its publication and the scheduler restarts it after backoff. Transient listing failures get one paced retry with jitter at the same cutoff, behind first attempts. Persistent gaps wait for the next sweep. These are local budgets. Confirm production quotas, bandwidth, end-to-end latency and single-owner routing before rollout.

## Unit evidence and reproducibility

[Catalog](https://docs.phoenix.trade/api/exchange/list-markets), [batch](https://docs.phoenix.trade/api/exchange/get-latest-market-stats), [native candles](https://docs.phoenix.trade/api/exchange/get-candles) and [funding formula](https://docs.phoenix.trade/phoenix/margin-and-risk/funding-rate) describe the sources. The trimmed public fixture discovery.fixture.json was captured with concurrent GET requests to https://perp-api.phoenix.trade using /v1/view/exchange/markets, /v1/markets/stats/latest and /v1/view/market/{symbol}. Capture time was 1797958348774–1797958349348 ms. Batch time was 1797958349000 ms. Catalog snapshot slot 484672977 and market views at slot 484672979 are close observations, not an atomic cross-endpoint read.

- Independently divide snapshot openInterestBaseLots by 10^baseLotsDecimals. BTC 5,221,286 at 4 yields 522.1286. kBONK 178,847 at −2 yields 17,884,700. Both agree with market view openInterest.ui and batch base units.
- The independent market view labels currentFundingRatePercentage explicitly. Its 3,600 s settlement interval and 28,800 s funding period convert the percentage to eight hours per the Phoenix formula. For kBONK, 0.0010666666666666667% × 8 agrees with batch 0.00853333333333%. ETH and AAPL also match within 1e−14 percentage points at matching marks. USDJPY is zero. No additional ×100 conversion applies.
- BTC, NEAR, GOLD and SOL had differing view estimates. BTC yielded 0.010046044370029301% versus 0.00993540080143% in the batch. The exact cause remains unverified. The public endpoint preserves the specified eight_hour_funding_rate without recalculating it. This check establishes the absolute units but does not prove every forecast matches the web UI or subsequent settlement.

Run `pnpm --filter @myboon/api test:phoenix` to reproduce the route, consumer, timing, failure and load fixtures. The load test uses simulated upstream latency. Reported wall times measure local Hono handling and JSON decoding separately from simulated time.
