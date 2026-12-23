# Phoenix discovery QA · #1496

[Independent plan](https://github.com/b-bhu/myboon/issues/1496#issuecomment-7977052643) tested on fc5f32b6, with 65674442 as the pre-fix comparison. Backend contract and integration used #1494 at 1fd6ecbf. No backend or legacy market paths changed.

**Pass** means the listed environment produced the expected result. **Blocked** means part of the requested journey still requires an environment or integration that was unavailable. There are no remaining reproduced failures in the automated runs. Native acceptance is outstanding.

## Environments and evidence

- **Unit** uses the real mobile parser, selection, formatting, session and persistence helpers under Node, with the plan's A/B data, controlled promises, device-storage substitute and timer mocks. Run `pnpm --filter hybrid-expo test:markets` (283 passed) and `pnpm --filter hybrid-expo test:meteora` (145 passed, some overlap). ESLint passed for the route and discovery folder. Full Expo tsc still reports the same three diagnostics as the base route at 10d67320. AmountInput:315 has TS2322. SwapComposer:742 and :752 have TS2769.
- **Web** uses React Native Web and Playwright in headless Chrome on Windows, 320×760 and 390×760 CSS pixels. Real screen, shared controls, Material Icons glyphs, mobile HTTP wrapper, parser and session. Stubbed wallet disconnected, localStorage adapter, safe area, letter fallback, SVG elements, navigation and focus. Playwright intercepted GET at the HTTP boundary and supplied A, plus a variant containing ±999 in the removed field, cold data, 503, blocked replies and C. C expands eight seed rows to 124 distinct IDs with repeated metrics and long names. A and C clocks start at 2026-12-21 12:37:00 UTC. B uses that cutoff and 12:37:42 as read time. No real trades, wallet or credentials.
- [320 recording](qa320.webm) · [390 recording](qa390.webm) · [request and focus traces](discovery-traces.txt). Download the WebM files for playback. Navigation callbacks change focus in this harness, so no native detail page appears. Trace offsets are milliseconds since the frozen start. A page reload or simulated focus return starts a new request. Large explicit clock jumps run due timers once. The extra pass blocks responses on return. The last two HTTP 200 entries are the integration run with observation time, comparison time, then label, symbol, mark, change and volume.
- **Integrated** runs the mobile fetch wrapper, parser and selector against a local HTTP server serving #1494's real Hono route. The public upstream was live, with the catalog restricted to BTC, kBONK, USDJPY, AAPL and GOLD. This is separate from the controlled browser results and from a deployed app run.
- **Native** was not run. The attached Android emulator was already running a separate project and Metro session. No isolated iOS target was available on Windows. Device gestures, assistive technology, native navigation, device storage, keyboard and actual frame rate still need device checks.

## Results by case

| Case | Result | Expected behavior checked and observation |
| --- | --- | --- |
| PH01 | Blocked | Web delayed A then displayed Markets, 24h and 4. Profile callback targeted Wallet with openApp=phoenix. Integrated returned HTTP 200 for cold and warm reads. Real Apps entry and back remain native checks. |
| PH02 | Pass · Web | A and the ±999 variant left only Market, change, Price, Vol and OI. No removed field or sentinel in the accessibility snapshot, no corresponding requests. Only the five sort keys exist. |
| PH03 | Blocked | Unit and Web verified $0.00001234, 151.237 without $, 40×, missing leverage, zero OI and letter fallbacks. A real failed native image decode was not exercised. |
| PH04 | Blocked | Web returned KBONK-PERP and USDJPY-PERP. Force clicks on disabled null/colliding identities did not navigate. Both panes share the same route guard. Native cold deep links remain open. |
| PH05 | Pass · Unit/Web | Starred BTC and kBONK at full offset, reloaded and removed both in Saved. Unit restart preserved listing IDs. Replacement identity was unstarred and late old success could not revert it. Native force-close remains untested. |
| PH06 | Pass · Unit/Web | A volume order kBONK, BTC, USD/JPY, NEW. Movers kept −12 before +9 and zero. Ascending magnitude covered in selector tests. |
| PH07 | Pass after fix · Unit | Raw string sort previously placed kBONK last. Normalized order now BTC, kBONK, NEW, USD/JPY. Metric tests sort 2, 10, 10.00001, 100, ties and nulls in both directions after reversing input. |
| PH08 | Pass · Unit/Web | All six query variants returned their intended identity. Unmatched search and clearing exercised in recordings. |
| PH09 | Pass · Web | Cancelled draft then applied Crypto, Losers and $100K. Three-value summary displayed. Clear restored list. Hardware back was not simulated. |
| PH10 | Pass · Unit | Each class, direction and inclusive $10K, $100K and $1M boundary checked with lower, equal, higher, zero and null values. |
| PH11 | Pass · Unit/Web | Movers shortcut retained two rows then cleared. Saved Bitcoin with three filters yielded 1, 0, 0, 1 for 12h, 6h, 24h, 12h. |
| PH12 | Pass · Web | Frozen A request log contained exactly one discovery GET through local actions. No search, star, sort or candle network dependency. Icon transport stubbed. |
| PH13 | Pass · Unit | B changed volume order only at 24h and BTC led Movers in each window. Price 112 and OI 5600 stayed fixed. |
| PH14 | Pass · Unit | Exact B slices start at 0, 12, 18 and end at 24 with 88. Null breaks the SVG path, constant series stays flat, all-null draws no line. |
| PH15 | Pass · Unit | Independent null change and null volume left valid metrics eligible. Zero remained distinct. Unknown class retained in All. |
| PH16 | Pass · Web/Integrated | Null T left $112 usable with no Movers. Warm response at +5000 ms restored rankings. Integrated at T=1797994680000 returned five ranked rows after cold start. |
| PH17 | Pass · Web | Last removal showed empty Saved. An all-missing row with valid T showed no movers. Clearing unmatched search and switching tabs recovered. |
| PH18 | Pass · Unit/Web | Fresh through 30000, [stale at 30001](clock30001-320.png), usable through 120000, [missing at 120001](clock120001-320.png). Failure did not renew timestamps. |
| PH19 | Pass after fix · Unit/Web | Comparison usable through 300000. At 300001 all windows lost history and Movers no longer reported a misleading search miss. Newer quote remained valid in staggered test. |
| PH20 | Pass after fix · Unit/Web | Failed refresh previously hid the stale catalog. [Stale notice](clock300001-390.png) now visible through 1800000. [Unavailable](clock1800001-390.png) at 1800001. |
| PH21 | Pass · Unit/Web | No requests during inactive clock intervals. Held return showed [expired history](resume320.png) then [unavailable catalog](resumeExpired390.png). Unit verified synchronous publication on activation. Native first-frame behavior not observed. |
| PH22 | Pass · Unit/Web | Uncached 503 and Retry restored A. Failed pull cleared spinner state. Scheduled failures retained bounded rows with a warning. |
| PH23 | Pass · Unit | Calls at 0, 20000, 300001, 300001, 2100002 ms. Overlap coalesced. New key phoenix:NEW_KEY survived late old success. Late failure could not clear restored four-row data. |
| PH24 | Blocked | Web scrolled C to bottom and back, stopped between columns and at OI, and targeted identity, change, price, volume and OI. Each callback matched the pinned ticker. Native flings and diagonal gestures remain unverified. |
| PH25 | Pass · Web | Movers, 6h, example search, Crypto, Market sort, star and ABC112-PERP focus round trip preserved offsets (220,580) and (104,580). Same-order refresh at 20000 ms retained input focus. Native keyboard and stack remain unverified. |
| PH26 | Blocked | Web accessibility snapshot, selected states, explicit up/down announcements and hidden duplicate metrics checked. Native VoiceOver, TalkBack, larger system text and themes remain unverified. |
| PH27 | Blocked | Market and Meteora suites passed. Shared controls, legacy adapter and detail files unchanged. Manual cross-venue app journeys remain outstanding. |