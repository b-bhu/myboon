# Interaction gallery

## Market chart

Open [Trading → Market chart](index.html?trading#Market%20chart) or the [standalone study](chart.html).
The three examples use the same component. Price supplies OHLC candles and volume, Liquidity adds upper and lower bounds, and Prediction supplies a probability line without volume. All examples are simulated.

[chart.js](chart.js) and [chart.css](chart.css) contain the chart. The [demo parent](chart-demo.js) supplies data, formatting, labels, the quote readout and the surrounding layout. The component never fetches data or reads wallet state. Do not load the demo script in a consuming screen.

```html
<link rel="stylesheet" href="../shared/tokens.css">
<div id="plot" style="height: 360px"></div>
<script src="chart.js"></script>
<script>
  const chart = MarketChart.mount(document.querySelector('#plot'), {
    candles: [
      {timeMs: 1704067200000, open: 10, high: 12, low: 9, close: 11, volume: 240},
      {timeMs: 1704067500000, open: 11, high: 13, low: 10, close: 12, volume: 315}
    ],
    formatPrice: value => value.toFixed(2),
    onInspect: bar => console.log(bar)
  });
</script>
```

- Supply ascending [MarketCandle](../../../apps/hybrid-expo/features/charts/market-chart.types.ts) records with millisecond timestamps. Volume is optional. For a line, pass `mode: 'line'` and records with `timeMs` and `value`. Pass a formatter for percentages or custom precision.
- For pinch transitions, pass nested minute intervals such as `intervals: [5, 15, 30, 60], initialInterval: 30`. Supply evenly spaced base bars starting at the first bucket boundary. Aggregation starts at the first record and can include a partial final bucket. Without this option, the chart shows the supplied bars at one interval.
- Supply optional `levels: [{ label: 'Upper', value: 154.5, color: '#06d6a0' }]` and `levelsTitle`. The levels tool appears only when levels exist. Each instance owns its drawing, zoom, level visibility and indicator state.
- Hold for 320 ms and slide to inspect. The parent receives the aggregated candle and interval in minutes through `onInspect`, then `null` on release. Plus and minus preserve the interval. Pinching can change it.
- The prototype mounts a snapshot. Mount again on the same host to replace its data and reset interaction state. Call `chart.destroy()` to release the observer and clear the host.

The [optional splitter](chart-split.js) belongs to the parent. Load it only when needed and give the wrapper a bounded height. Omit `resizable` for a fixed split. Double-tap the handle to reset. Keyboard users can focus it and use the arrow keys or Enter.

```html
<chart-split resizable data-min-chart="266" data-min-panel="124" data-initial-panel="177">
  <div slot="chart">…</div>
  <div slot="panel">…</div>
</chart-split>
```

## Gallery controls

Open [index.html](index.html) in a browser from a checkout. No build or wallet connection is required. GitHub displays the HTML source. To focus a single demo, append its fragment to the local file URL, for example `index.html#BStretch`. Reload after changing a fragment manually. Use the expand button to read each study’s interaction notes.

The original names identify the HTML studies. Use descriptive names in `apps/hybrid-expo/components/ui/`. The issue sets the behavior and scope, the gallery demonstrates motion, and the [Wallet mock](../wallet.mock.html) sets the in-context layout. The [interaction notes](../wallet.mock.md) explain the scenarios. All amounts and transaction outcomes are simulated.

| Issue | Native work | Gallery study | What to inspect |
| --- | --- | --- | --- |
| [#1442](https://github.com/b-bhu/myboon/issues/1442) | Motion and examples | [BConfirm](index.html#BConfirm) · [source](actions.js#L117) | Interrupt a hold and watch it rewind. Use the wall for example selection and reset. The native examples stay developer-only. |
| [#1443](https://github.com/b-bhu/myboon/issues/1443) | RollingNumber | [BNumber](index.html#BNumber) · [source](values.js#L25) | Change values mid-roll. Keep unchanged places steady. Wallet defines masking, precision and final typography. |
| [#1444](https://github.com/b-bhu/myboon/issues/1444) | AmountInput and AmountKeypad | [BAmountInput](index.html#BAmountInput) · [source](values.js#L72) | Switch between presets and manual edits. Open Wallet → Swap → Pay for the keypad, keyboard lift and dismissal. The keypad has no separate wall card. |
| [#1445](https://github.com/b-bhu/myboon/issues/1445) | StretchSlider | [BStretch](index.html#BStretch) · [source](stretch.js#L13) | Drag to the limit and back for the growing fill, grip and clipping. Wallet → Swap governs the percentage scale and persistent shortcuts. Keep the mascot optional and off in Wallet. |
| [#1446](https://github.com/b-bhu/myboon/issues/1446) | HoldToConfirm | [BConfirm](index.html#BConfirm) · [source](actions.js#L117) | Release early, retry, then try the two-tap option. The shared sweep governs timing. Wallet supplies the label, secondary detail and inline outcome. |
| [#1447](https://github.com/b-bhu/myboon/issues/1447) | ActionTray | [BTray](index.html#BTray) · [source](actions.js#L37) | Step forward and back to inspect height transitions. Wallet governs dock geometry, search lift and dismissal. |
| [#1448](https://github.com/b-bhu/myboon/issues/1448) | SegmentedControl | [BSegment](index.html#BSegment) · [source](values.js#L238) | Switch rapidly to inspect the selected surface. Wallet → Receive and Holdings define the two layouts. |
| [#1449](https://github.com/b-bhu/myboon/issues/1449) | RangeIndicator | [BRange](index.html#BRange) · [source](values.js#L172) | Inspect the interval and markers. Wallet position cards govern read-only behavior. Do not port the wall’s editable handles. |
| [#1450](https://github.com/b-bhu/myboon/issues/1450) | useTimeScrubber | [BScrubber](index.html#BScrubber) · [source](discovery.js#L29) | Glide across the sample chart. Wallet → Solana defines linked rows. Use UTC timestamps and preserve missing samples. |
| [#1451](https://github.com/b-bhu/myboon/issues/1451) | Wallet action integration | [BStretch](index.html#BStretch) · [source](stretch.js#L13) | Use Wallet → Swap, Move and Send for composition. Combine the amount, slider and hold studies with the existing controllers. |

[Hold timing](confirm.js) is shared with Wallet. For the combined action flow, also try [amount entry](index.html#BAmountInput), [rolling digits](index.html#BNumber), [tray transitions](index.html#BTray) and [confirmation](index.html#BConfirm). The other studies are exploratory. Publishing them does not add native implementation scope.
