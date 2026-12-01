/**
 * Portfolio row taps — select the app view or fall back to the legacy
 * route (issue #774).
 *
 * One decider for every Portfolio app-row press: when the screen passes
 * `onSelectApp`, a row the Wallet has an app view for dispatches
 * `{ type: 'select', app }` (Table, Map and Cards all share that single
 * dispatcher in PortfolioSection); anything else keeps its legacy route.
 * Unknown keys never reach the reducer so a future row cannot crash the
 * shell.
 */

/** App keys the Wallet has an app view for; `spot` is not a PortfolioAppKey but opens one. */
export type PortfolioAppSelectKey = 'polymarket' | 'phoenix' | 'pacifica' | 'meteora' | 'spot';

/** The action a row press resolves to: dispatch `select`, or call the row's legacy opener. */
export type PortfolioRowOpen =
  | { type: 'select'; app: PortfolioAppSelectKey }
  | { type: 'legacy' };

/** Keys that open a Wallet app view when `onSelectApp` is passed. */
const APP_VIEW_KEYS: readonly string[] = ['polymarket', 'phoenix', 'pacifica', 'meteora', 'spot'];

/**
 * Resolve a Portfolio row press. With `hasSelectApp` a known app key
 * returns `{ type: 'select', app }`; without it — or for an unknown key —
 * the row falls back to `{ type: 'legacy' }`.
 */
export function portfolioRowOpen(app: string, hasSelectApp: boolean): PortfolioRowOpen {
  if (hasSelectApp && APP_VIEW_KEYS.includes(app)) {
    return { type: 'select', app: app as PortfolioAppSelectKey };
  }
  return { type: 'legacy' };
}
