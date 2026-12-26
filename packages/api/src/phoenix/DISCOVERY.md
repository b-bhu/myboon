# Public Phoenix discovery v1

`GET /perps/phoenix/discovery` returns one JSON document for Markets, Movers and Saved. It requires no authorization, wallet, builder credentials or journal. The response uses `Cache-Control: no-store` because the server enforces age limits on every read. The older symbol, list, status and candle contracts are unchanged.

## Example

Synthetic rows for a daily batch and a new listing. All clocks are UTC epoch milliseconds.

```json
{
  "catalogAsOfMs": 1797943040000,
  "catalogFreshness": "fresh",
  "comparisonAsOfMs": 1797943060000,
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
      "windows": {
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
      "windows": {
        "24h": {"changePct":null,"volumeUsd":null,"coverage":"missing"}
      }
    }
  ]
}
```

## Consumer rules

- Use `marketId` for saved identities. It contains the Phoenix market public key. Use `symbol` for app routing and preserve `venueSymbol` for native requests. Fold case and punctuation for search. If two tickers normalize to the same key, keep both listings and withhold the ambiguous data. Use the venue name, falling back to display symbol when absent. Classes are crypto, stocks, commodities, fx and unknown. Include unknown in All.
- `maxLeverage` is the highest published multiplier. Status and isolated-only come from the catalog. A null restriction is unknown. Prefer the app token icon, then a same-origin proxy for the catalog's hashed phoenixcdn.trade logo. A null or failed icon uses the letter fallback.
- Price is the latest mark in USD. OI is batch base units times that same mark in USD. Funding is the batch eight-hour forecast in **percentage points**. For example, 0.008 displays as 0.008%.
- Discovery exposes only the 24h column. Use the native daily fields from the same stats row as the mark. Change is 100 × (mark_price − prev_day_mark_price) / prev_day_mark_price when the baseline is positive. Volume is day_volume_usd. Phoenix defines the daily boundary. These values can differ from a rolling chart window.
- Sort Markets and Saved by volume and Movers by absolute change. Missing change excludes a listing from Movers. Preserve zero. Coverage describes whether both metrics, one or neither are present.
- comparisonAsOfMs is the newest usable row timestamp. Each row expires by its own statsAsOfMs. seriesStepMs remains for compatibility. No per-symbol candle requests or sparklines are required for discovery.

## Operations

One active API process must own these routes. Route discovery and its icon subpath to a single dedicated upstream pool with one active process and passive failover. Each process has an independent in-memory cache and starts its own scheduler on first demand. Do not distribute these reads across all API replicas. There is no distributed lock or durable cache. A restart starts cold. A catalog observed after startup changes membership atomically. For replacements, new listings and resolved ticker collisions, discard earlier data through the first observed listing boundary. Honor a later explicit listedAtMs. The public catalog sampled did not expose a listing timestamp. On cold start the API relies on native Phoenix history for that listing and cannot detect a ticker reuse that occurred entirely offline.

Configuration uses positive integer milliseconds. Prefix the following settings with `PHOENIX_DISCOVERY_`.

| Setting | Default | Effect |
| --- | ---: | --- |
| STATS_FRESH_MS | 30000 | Fresh through this age from batch timestamp_ms |
| STATS_MAX_MS | 120000 | Stale through this age, then missing |
| CATALOG_FRESH_MS | 300000 | Fresh through this age from successful local receipt, also catalog refresh interval |
| CATALOG_MAX_MS | 1800000 | Stale through this age, then unavailable |

On first read, fetch the catalog and latest stats concurrently. Refresh the batch every 15 seconds or sooner when configured. Share in-flight reads, back off on errors and honor Retry-After.
## Unit evidence and reproducibility

[Catalog](https://docs.phoenix.trade/api/exchange/list-markets), [batch](https://docs.phoenix.trade/api/exchange/get-latest-market-stats), [native candles](https://docs.phoenix.trade/api/exchange/get-candles) and [funding formula](https://docs.phoenix.trade/phoenix/margin-and-risk/funding-rate) describe the sources. The trimmed public fixture discovery.fixture.json was captured with concurrent GET requests to https://perp-api.phoenix.trade using /v1/view/exchange/markets, /v1/markets/stats/latest and /v1/view/market/{symbol}. Capture time was 1797958348774–1797958349348 ms. Batch time was 1797958349000 ms. Catalog snapshot slot 484672977 and market views at slot 484672979 are close observations, not an atomic cross-endpoint read.

- Independently divide snapshot openInterestBaseLots by 10^baseLotsDecimals. BTC 5,221,286 at 4 yields 522.1286. kBONK 178,847 at −2 yields 17,884,700. Both agree with market view openInterest.ui and batch base units.
- The independent market view labels currentFundingRatePercentage explicitly. Its 3,600 s settlement interval and 28,800 s funding period convert the percentage to eight hours per the Phoenix formula. For kBONK, 0.0010666666666666667% × 8 agrees with batch 0.00853333333333%. ETH and AAPL also match within 1e−14 percentage points at matching marks. USDJPY is zero. No additional ×100 conversion applies.
- BTC, NEAR, GOLD and SOL had differing view estimates. BTC yielded 0.010046044370029301% versus 0.00993540080143% in the batch. The exact cause remains unverified. The public endpoint preserves the specified eight_hour_funding_rate without recalculating it. This check establishes the absolute units but does not prove every forecast matches the web UI or subsequent settlement.

Run pnpm --filter @myboon/api test:phoenix to exercise batch parsing, concurrent readers, expiry and relisting.
