/**
 * Cross-venue total aggregation for the combined portfolio (issue #653).
 *
 * Extracted from `useProtocolAccounts` so the rule that decides what counts
 * toward the total is testable without React. The hook calls this; it is the
 * only place the total is computed.
 *
 * PURE — no react or react-native imports.
 */

import {
  WALLET_PROTOCOL_IDS,
  type WalletProtocolId,
  type WalletSourcesState,
  type WalletTotals,
} from '@/features/wallet/wallet.types';

/**
 * A source counts toward the total whenever it holds a real, previously
 * fetched value — resolved, stale, or mid-retry while a prior value is still
 * retained — so a retry in flight never makes the total dip (TC-STATE-003,
 * TC-STATE-005). A source that has never resolved contributes nothing.
 */
function hasValue(sources: WalletSourcesState, id: WalletProtocolId): boolean {
  return sources[id].valueUsd !== null && sources[id].resolvedAt !== null;
}

/**
 * True when at least one venue is still working or has failed outright while
 * others have values — the total on screen is then a lower bound and must say
 * so rather than silently undercounting (#653 acceptance: "indicates the total
 * is partial rather than silently undercounting").
 *
 * A venue sitting `idle` is not counted as partial: idle means nothing was
 * ever requested of it, which is the normal state for a venue the user has not
 * connected (Polymarket without an authenticated client).
 */
export function isTotalPartial(sources: WalletSourcesState): boolean {
  const anyResolved = WALLET_PROTOCOL_IDS.some((id) => hasValue(sources, id));
  if (!anyResolved) return false;
  return WALLET_PROTOCOL_IDS.some((id) => {
    const status = sources[id].status;
    if (status === 'loading') return !hasValue(sources, id);
    return status === 'failed' || status === 'stale';
  });
}

/**
 * What the Solana chain row shows: only the venues whose money sits on Solana
 * (Spot, Meteora, Phoenix, Pacifica). Polymarket's cash lives on Polygon and
 * belongs to the Polygon row; counting it here showed the same dollars under
 * both chains. The portfolio total (`computeWalletTotals`) still counts every
 * venue once.
 *
 * Null when none of those venues has a value yet — unknown, never a zero we
 * did not measure.
 */
export function computeSolanaChainTotal(sources: WalletSourcesState): number | null {
  const onSolana = WALLET_PROTOCOL_IDS.filter((id) => id !== 'polymarket' && hasValue(sources, id));
  if (onSolana.length === 0) return null;
  return onSolana.reduce((sum, id) => sum + (sources[id].valueUsd ?? 0), 0);
}

export function computeWalletTotals(sources: WalletSourcesState): WalletTotals {
  const resolved = WALLET_PROTOCOL_IDS.filter((id) => hasValue(sources, id));
  if (resolved.length === 0) {
    return { totalUsd: null, mix: {}, lastResolvedAt: null };
  }

  const totalUsd = resolved.reduce((sum, id) => sum + (sources[id].valueUsd ?? 0), 0);

  const mix: Partial<Record<WalletProtocolId, number>> = {};
  resolved.forEach((id) => {
    mix[id] = totalUsd > 0 ? (sources[id].valueUsd ?? 0) / totalUsd : 0;
  });

  const lastResolvedAt = resolved.reduce<number | null>((latest, id) => {
    const at = sources[id].resolvedAt;
    if (at === null) return latest;
    return latest === null ? at : Math.max(latest, at);
  }, null);

  return { totalUsd, mix, lastResolvedAt };
}

/** Home only. Keep the unprojected summary for exits and transaction checks. */
export function portfolioScope(
  solana: string | null,
  deposit: string | null,
  summary: import('@myboon/shared/wallet-summary').WalletSummary | null,
  raw: WalletSourcesState,
  mapped: import('./wallet-summary.mapping').WalletAppSourceStates | null,
) {
  const sources = { ...raw };
  const apps = summary ? { ...summary.apps } : null;
  for (const id of WALLET_PROTOCOL_IDS) {
    if (id === 'pacifica' || !(id === 'polymarket' ? deposit : solana)) {
      sources[id] = { status: 'idle', valueUsd: null, resolvedAt: null, error: null, detail: null };
      if (apps) apps[id] = { status: 'not_connected', summary: null, valueUsd: null };
    } else if (sources[id].valueUsd !== null && !Number.isFinite(sources[id].valueUsd)) {
      sources[id] = { ...sources[id], valueUsd: null };
      if (apps) Object.assign(apps, { [id]: { ...apps[id], valueUsd: null } });
    } else if (apps && mapped?.[id].status === 'stale') {
      // Retain the last value for display. The matching source stays stale and cannot fund actions.
      Object.assign(apps, {
        [id]: { status: 'ok', valueUsd: mapped[id].valueUsd, summary: mapped[id].summary },
      });
    }
  }
  // Helius adds only priced tokens. An empty sum for non-empty, entirely
  // unmarked holdings is unknown, unlike a wallet with no tokens.
  const spot = apps?.spot.summary;
  if (spot?.tokens.length && spot.tokens.every((t) => t.valueUsd === null) && sources.spot.valueUsd === 0) {
    sources.spot = { ...sources.spot, valueUsd: null };
    if (apps) apps.spot = { ...apps.spot, valueUsd: null };
  }
  return {
    sources,
    totals: computeWalletTotals(sources),
    summary: summary && apps ? { ...summary, apps } : null,
    legacyFunded: !!solana && !!raw.pacifica.valueUsd,
  };
}
