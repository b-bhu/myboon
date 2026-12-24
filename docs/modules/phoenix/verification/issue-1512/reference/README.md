# Phoenix Profile visual reference

[Issue #1512](https://github.com/b-bhu/myboon/issues/1512) governs production behavior. See the [38 QA cases](https://github.com/b-bhu/myboon/issues/1512#issuecomment-8035728067) for expected data and interactions. The PNGs show the unmodified synthetic HTML mock. **Omit Demo, historical returns, unverified position ROI, and all mutation controls including Cancel.** Mask the entire sensitive display, including information the mock leaves visible in 04. Retain utilization as a percentage.

Rendered locally with Playwright Core and Chrome (Chromium 159.0.8154.113), Windows, UTC, 1× scale, default fonts, dark theme. Source `docs/design/phoenix.mock.temp.html` (`initProfile`) with local styles, scripts, sample data and token icons. HTML SHA-256 `9EA27A43A085187251B6FE34EF9622AF4301801522D48BFDD9F2B50A3EDBEAC6`. These are viewport captures without device insets. No native or Expo verification is implied.

| Interaction | 320 × 568 | 390 × 844 |
| --- | --- | --- |
| Discovery → Profile, default 1D and Positions | [01-overview](320-01-overview.png) | [01-overview](390-01-overview.png) |
| Drag chart to 55% and hold. Browser focus outline visible | [02-scrub](320-02-scrub.png) | [02-scrub](390-02-scrub.png) |
| Release and choose 3M for a loss | [03-loss](320-03-loss.png) | [03-loss](390-03-loss.png) |
| Return to 1D and hide balances | [04-private](320-04-private.png) | [04-private](390-04-private.png) |
| Reveal and scroll down to all positions | [05-positions](320-05-positions.png) | [05-positions](390-05-positions.png) |
| Expand BTC long at mark | [06-long](320-06-long.png) | [06-long](390-06-long.png) |
| Select near 8% of slider width. Rounding differs by width | [07-what-if](320-07-what-if.png) | [07-what-if](390-07-what-if.png) |
| Expand SOL short and scroll to bottom. Check pinned tabs at 320 | [08-short](320-08-short.png) | [08-short](390-08-short.png) |
| Open orders from discovery | [09-orders](320-09-orders.png) | [09-orders](390-09-orders.png) |
| History in UTC | [10-history](320-10-history.png) | [10-history](390-10-history.png) |
| SOL detail → Profile, SOL first | [11-market-first](320-11-market-first.png) | [11-market-first](390-11-market-first.png) |
| SOL detail → Profile → Open orders, SOL first | [12-market-orders](320-12-market-orders.png) | [12-market-orders](390-12-market-orders.png) |

Compare hierarchy and spacing first. At 320 the first rail extends below the fold. The tab strip in 08 shows a sliver of the previous row through its rounded corners. Use an opaque sticky backing in production. The mock does not cover light mode, scaled text, partial coverage, unavailable data, ordinary limits, connection states or errors. Verify these separately with synthetic fixtures.
