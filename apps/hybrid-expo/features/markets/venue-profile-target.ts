/**
 * Maps a venue adapter's `venueId` to the `openApp` id of the Wallet app view
 * that shows that venue's account (issue #1178). The Wallet accepts these ids
 * in `features/home/open-app-param.ts`. `null` means the Wallet has no app
 * view for the venue (today: orca) — the venue's market screen then shows no
 * profile button.
 */

const VENUE_TO_OPEN_APP = {
  phoenix: 'phoenix',
  pacifica: 'pacifica',
  meteora: 'meteora',
  polymarket: 'polymarket',
} as const;

export type VenueOpenAppId = (typeof VENUE_TO_OPEN_APP)[keyof typeof VENUE_TO_OPEN_APP];

export function venueOpenAppId(venueId: string): VenueOpenAppId | null {
  return venueId in VENUE_TO_OPEN_APP
    ? VENUE_TO_OPEN_APP[venueId as keyof typeof VENUE_TO_OPEN_APP]
    : null;
}
