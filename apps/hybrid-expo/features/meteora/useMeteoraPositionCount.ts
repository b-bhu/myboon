/**
 * useMeteoraPositionCount — the Pools header profile icon's small count
 * badge (#1090): the wallet's open Meteora positions.
 *
 * Reads the wallet's existing Meteora positions summary — the
 * `GET /wallet/meteora/positions` answer (#867) the Wallet's own Meteora
 * app view shows (#901), one row per open position — through
 * `useMeteoraPositions`; every open position is one row, and the badge
 * counts those rows. No new API.
 *
 * Returns the count, or null while the read has not landed or failed:
 * a null or 0 count means "no badge" (MeteoraPoolsHeader renders the badge
 * only for a positive count), so an unreadable positions read never shows
 * a badge and never raises an error on the Pools screen.
 */

import { useMeteoraPositions } from '@/features/wallet/app-view/useMeteoraPositions';

export function useMeteoraPositionCount(solana: string | null): number | null {
  const { positions } = useMeteoraPositions(solana);
  return positions === null ? null : positions.length;
}
