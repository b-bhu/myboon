/**
 * App view — the stale tab body (issue #942, design wallet.html frame
 * "9. States > App view · stale", ".tabbody.held").
 *
 * While the app view's summary is stale (appIsStale, app-stale.ts, #864),
 * the body under the tab row — Positions, Orders or History — dims to 60%;
 * the tab row (PortfolioTabBar) above stays full strength and tappable. The
 * dim lifts as soon as the retry clears the stale error, and never applies
 * while loading, failed with no held value or healthy.
 *
 * Plain module: no React, no fetch — unit-tested with tsx --test
 * (tab-body-dim.test.ts).
 */

/**
 * Design ".held": the dim the held/stale body shows. Plain `0.6 | 1` so the
 * return type can never drift from the design's two opacities.
 */
export function tabBodyOpacity(stale: boolean): 0.6 | 1 {
  return stale ? 0.6 : 1;
}

/**
 * The apps whose summary call AppView owns and passes down as `summaryState`
 * (#942): Phoenix, Pacifica and Meteora. Spot keeps its own hook call
 * (SpotTokenList) and Polymarket is not in this unit (#772 / #774); unknown
 * ids make no call either.
 */
export function appViewOwnsSummary(app: string): boolean {
  return app === 'phoenix' || app === 'pacifica' || app === 'meteora';
}
