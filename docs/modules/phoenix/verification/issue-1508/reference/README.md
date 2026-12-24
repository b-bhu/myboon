# Phoenix trade sheet visual reference

[Reviewed issue](https://github.com/b-bhu/myboon/issues/1508) · [48 QA cases](https://github.com/b-bhu/myboon/issues/1508#issuecomment-8018846213) · [Designer handoff](https://github.com/b-bhu/myboon/issues/1508#issuecomment-8018901605)

Start with the empty ticket and populated long below. These 1× Chromium captures show the design workspace's docs/design/phoenix.mock.temp.html#BTC using b/direction.js, b/stretch.js, b/confirm.js and shared/market-chart.js. The design seeds $100. Clear margin and dismiss the pad to see the intended empty opening state. All prices, availability, depth, caps and balances are illustrative. The issue defines production data, Cross sizing, review, signing and result behavior. The mock has no final review screen.

| State | 390 × 844 | 320 × 568 |
|---|---|---|
| Empty margin and disabled hold | [390](390-empty.png) | [320](320-empty.png) |
| Populated long, 100 USDC at 5× | [390](390-long.png) | [320](320-long.png) |
| Short and passive ask | [390](390-short.png) | [320](320-short.png) |
| Expanded limit ruler and exact price | [390](390-limit.png) | [320](320-limit.png) |
| Read-only market inspection | [390](390-inspect.png) | [320](320-inspect.png) |
| Margin keypad | [390](390-keypad.png) | [320](320-keypad.png) |
| Take profit 1% and stop loss 0.5% | [390](390-exits.png) | [320](320-exits.png) |
| Collapsed exit summary | [390](390-summary.png) | [320](320-summary.png) |

On short screens compare [the scrolled long ticket](320-long-bottom.png) and [the chart above the summary](320-summary-top.png) with their matching views in the table. Some editors and small viewport captures are scrolled to keep the relevant controls in view. Keep the complete ticket reachable. These images are mock references only. Record implementation evidence separately.
