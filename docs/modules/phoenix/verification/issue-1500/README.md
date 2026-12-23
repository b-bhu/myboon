# Phoenix detail verification · #1500

App code debabf61f8f8a9586b4a45b608d761d75fc40c98 on #1497 at 87004b5b. [Pre-build case definitions and fixtures](https://github.com/b-bhu/myboon/issues/1500#issuecomment-7988914249). Subsequent evidence-only commit contains these captures.

## Sources and behavior

The quote uses the REST mark, then marketStats mark. Both signed changes use the corresponding yesterdayPrice or prevDayMarkPrice. REST open interest is already USD. Only the subscription's base open interest gets multiplied by the mark. The plot uses the existing trade OHLC and trade candle stream, including the existing optional external chart history. Its price axis can legitimately differ from the headline. Hold to inspect the trade close and UTC time. Release restores the latest mark. Other charts retain pinned inspection by default.

24h highs and lows use only nested mark OHLC. Each request ends at T, the most recent five-minute UTC boundary, and requires every distinct start in [T−24h, T). At 12:37:42 the cutoff is 12:35 and the forming candle is excluded. A single native 5m request with count 289 accommodates an inclusive end. Only the 288 required starts count. A failed read or missing coverage yields dashes and retries within 30 seconds. A successful window rolls at the next boundary. Chart and Feed actions do not change this clock.

The Feed window starts at the first visible candle and ends one interval past the last. A settled viewport waits 220 ms before fetching. A focused, active live edge refreshes 30 seconds after a complete result. Blur, background, hiding or a new query cancels the previous walk. Reader numbers are newest first. Selecting a candle cycles that candle’s reports, and Older and Newer stop at the ends.

## Setup and replay

The browser runs on Windows with Playwright Chrome touch input, React Native Web, dark product theme, zero safe-area insets and UTC clock fixed at 2026-12-21 12:00. Width 320 uses Asia/Kolkata and 390 uses UTC. Height is 820 CSS pixels. Both Expo route modules, market HTTP wrapper and parsers, shared chart including gesture handler and SVG, reader, wallet eligibility logic, and order sheet rendered. Expo navigation, focus, local storage, wallet, external connection dialog, image and animation adapters used controlled replacements. No full device build, emulator, live venue, production database or real wallet. Non-GET requests were blocked. The detail run counts write requests, transaction construction and wallet sign/send attempts together. Zero attempts at both widths.

Use the linked QA data for requests and fixed clocks. Supply notifications to WebSocket onmessage using the existing venue parser. The primary run serves four hourly bars for W and adds 09 and 10 to page one, duplicate 07 to page two and 01 to page three. The separate pan run starts with 60 candles and returns 55 older bars per request. The discovery run uses 100 synthetic ABC listings. For the integration run, the actual #1494 Hono routes at 1fd6ecbf and #1499 Hono route at 74272512 produced fixture responses with controlled upstream and PostgREST reads. These were served unchanged to the mobile HTTP clients. No backend code in this branch.

| Interaction | 320 px | 390 px |
| --- | --- | --- |
| Markers, line, rail, report, toggle, Trade, wallet change, unsupported listings, gap, errors, retry, inspection and intervals | [Video](qa320-detail.webm) · [Trace](320.json) | [Video](qa390-detail.webm) · [Trace](390.json) |
| Discovery round trip | [Video](qa320-return.webm) · [Offsets](320-return.json) | [Video](qa390-return.webm) · [Offsets](390-return.json) |
| Integrated catalog and single market, untagged NVIDIA, second page, empty ETH, profile | [Video](qa320-integrated.webm) · [Queries](320-contracts.json) | [Video](qa390-integrated.webm) · [Queries](390-contracts.json) |

[Identity ordering](identity.json) · [Guards and reconnect](guards.json) · [Pan and zoom](qa390-pan.webm) · [Pan queries and accessibility tree](pan.json) · [Feed races](qa390-races.webm) · [Race trace](races.json). Download WebM files for playback. Traces show request order and selected render checkpoints. The clock is fixed, so ordering is more informative than wall-clock time.

![320 px initial detail](320-initial.png) ![390 px line mode](390-line.png)

## Results

Pass means the behavior was observed in the listed controlled environment or tested directly. Partial identifies additional checks that remain open.

| ID | Result | Evidence |
| --- | --- | --- |
| PD01 | Pass | Discovery taps passed the selected ID and reused fresh context. Held BTC read rendered no Trade or Feed. Initial quote, pair, venue and 40× appeared after verification. No legacy list call. |
| PD02 | Pass | Held identity and held market independently. Both blocked until verification. Stale cache rejected by unit test, stale response unavailable in guards. |
| PD03 | Pass | kBONK $0.00001234, USD/JPY 151.237 and +1.237, USD volume/OI and no timeline calls. Header maximum conditional on positive market leverage. |
| PD04 | Pass | Unknown 404, market and discovery 503, missing or mismatched key, stale and collision blocked detail. Hidden collision and null routes tested with full parser. Corrected route recovered. |
| PD05 | Pass | Held P, opened Q, released P. Q remained. Selected P with fresh Q unavailable, explicit Q succeeded. Unit tests also cover replaced and duplicated symbols. |
| PD06 | Pass | Movers, 6h, example, Crypto, Market sort and star. ABC19-PERP with phoenix:test19. Both offsets retained at (220,580) and (104,580). Profile emitted openApp=phoenix. |
| PD07 | Pass | 112, +$12, +12.00%, $8.4M, $5,600. Trade close 140 left mark 112. Stats rendered 97, −$3, −3.00%, $9.1M, $4,850. |
| PD08 | Pass | Unit cases include zero change, missing, nonpositive and infinite inputs. USD zero uses numeric price formatter, missing uses dash. No funding field or funding request. |
| PD09 | Pass | One 5m native read, count 289, start 1797768000000, end 1797854400000. Mark 118/89 despite trade 190/40. Every interval retained 118. |
| PD10 | Pass | Unit checks removed start, duplicate, external replacement, invalid nested field and external outlier. Incomplete range is null, complete native range remains 118/89. |
| PD11 | Pass | Unit cutoff 12:35 at 12:37:42. Advancing five minutes without incoming data invalidated the old day. Complete next window replaced the exiting extremes. |
| PD12 | Pass | Detail videos exercise all six intervals and both modes. Single shared picker. No duplicate chrome or position section. |
| PD13 | Pass | Long press showed 119 at 12:00 UTC, stats arrived during inspection, release restored 97. Pan trace includes wheel zoom and keyboard End. |
| PD14 | Pass | Six earlier pages in pan run, stable 40–41 bar shifts, End returned to latest. Same-bucket revision 140, next candle extended window to 15:00. Initial and older read retry, resubscribe and stale socket 777 ignored. |
| PD15 | Pass | All seven exact slugs in detail, contract and race traces. NVIDIA direct report, Bitcoin wrong subject omitted, unsupported FX and kBONK made no Feed calls. |
| PD16 | Pass | W identical at both timezones. 5m four bars ended 10:20 in browser. Three-bar 10:15 end, midnight and daily bounds in unit tests. |
| PD17 | Pass | C1 and C2 kept filters. Exact order 08,07,06,05,04,03,02. Groups 1,1,3,2. No 01,09,10 or duplicate. |
| PD18 | Pass | Removing 12:00 gave six and a gap state. Unit gap-only 07 had no marker. 03/04 remained on opposite sides. |
| PD19 | Pass | Initially 08. Marker taps selected 03 then 06. Line mode retained highlight. Unit checks cycle 06→05→04. |
| PD20 | Pass | Rail reached 02 at 7/7. Newer to first, Older to 05 at 4/7. End of report 5 verified, return retained line and selection. |
| PD21 | Pass | Injected head moved 05 from 4/7 to 5/8. Unit windows retained 05 until clipped then selected 11, regrouped under 4h. |
| PD22 | Pass | One Feed switch hid both. Delayed page could not reveal the hidden reader. Show restored 05. |
| PD23 | Pass | Empty ETH, first/second page failure, overlapping retry and cursor cycle. Incomplete walks offered retry, kept Trade and chart. |
| PD24 | Pass | Held BTC continuation across hiding and ETH transition. ETH stayed empty. Pan trace coalesces gesture moves, no per-tick or per-marker fetch. |
| PD25 | Pass | Fired captured refresh callback, inserted 11, simulated blur, fired obsolete callback with zero new calls, restored focus and preserved 05. Background AppState uses the same gate, native lifecycle unverified. |
| PD26 | Pass | Trade→Cancel and simulated A→same-screen ticket retained 05 and line. No submit/sign/send attempts. |
| PD27 | Partial | Unsent 744 in A, switching B hid the sheet and reopened clean. Halted listing disabled Trade. Position reads removed from this view. Delayed external provider callbacks and actual device session transitions not exercised. |
| PD28 | Partial | Both sizes, product theme, touch, keyboard End, accessibility tree with chart, Feed, rail, controls and disabled Newer. Native screen readers, device text scaling and other system appearances unverified. |
| PD29 | Partial | Discovery and shared chart browser smoke plus automated Feed, markets and Wallet regression suites. No browser walkthrough of every other venue or native Wallet entry point. |
| PD30 | Pass | Real route outputs, verified pubkey, NVIDIA 12+1 and ETH empty. Both API branches remain rollout dependencies. #1497 open at base check. |
| PD31 | Pass with baseline | Commands below. Mobile typecheck has three unchanged baseline diagnostics. |

## Commands

Run in `apps/hybrid-expo`. The suites overlap.

- `pnpm test:markets` passed 289, including six new detail tests.
- `pnpm test:charts` passed 82 including mid-drag prepend.
- `pnpm test:feed` passed 493.
- `pnpm test:wallet` passed 728.
- `pnpm exec eslint` on changed mobile source, routes and tests passed.
- `pnpm exec tsc --noEmit` returned identical diagnostics on 87004b5b and the candidate. TS2322 in AmountInput/index.tsx line 315 and TS2769 in SwapComposer.tsx lines 742 and 752 concern numeric transitionDuration. No new diagnostics.
