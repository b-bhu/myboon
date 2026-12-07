/**
 * summaryEvmAddress — the `evm` argument every wallet summary call sends (#1005).
 *
 * The summary server takes `evm` as the already-resolved Polymarket deposit
 * (trading) wallet (spike #729) — never the Privy owner address. The owner
 * address keeps its own uses (chain row, Receive) via `chainAddress`. Move reads
 * Polymarket cash from the summary, so it gets this deposit wallet too.
 * `tradingAddress` is null until the SecureClient is restored or enabled;
 * a null (or blank) input means "not resolved yet", so the caller sends no
 * `evm` and the server answers Polymarket as `not_connected`.
 */
export function summaryEvmAddress(tradingAddress: string | null | undefined): string | null {
  if (!tradingAddress) return null;
  const trimmed = tradingAddress.trim();
  return trimmed ? trimmed : null;
}
