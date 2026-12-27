// Discover is a bounded preview. These filters never restrict global search or history.
export const competitions = [
  { code: 'epl', slug: 'premier-league', region: 'England' },
  { code: 'ucl', slug: 'ucl', region: 'Europe' },
  { code: 'lal', slug: 'la-liga', region: 'Spain' },
  { code: 'bun', slug: 'bundesliga', region: 'Germany' },
  { code: 'sea', slug: 'sea', region: 'Italy' },
  { code: 'fl1', slug: 'ligue-1', region: 'France' },
];

export const leagueTags = new Map(competitions.map(league => [league.code, league.slug]));
leagueTags.set('nba', 'nba');
leagueTags.set('crint', 'international-cricket');

export type PredictionCategory = 'Crypto' | 'Politics' | 'World';

export const discoveryFilters = {
  windowDays: 14,
  leagues: [
    { code: 'epl', limit: 12, liveHours: 3 },
    { code: 'nba', limit: 4, liveHours: 4 },
    { code: 'crint', limit: 4, liveHours: 144 }, // Test matches span multiple days.
  ],
  categories: [
    { category: 'Crypto', tag: 'crypto', limit: 4 },
    { category: 'Politics', tag: 'politics', limit: 4 },
    { category: 'World', tag: 'geopolitics', limit: 4 },
  ] as { category: PredictionCategory; tag: string; limit: number }[],
  // Optional exact binary market slugs, validated like every other live question.
  pins: [] as { category: PredictionCategory; slug: string }[],
  blockedSlugs: ['halftime', 'exact-score'],
  btc5m: 'btc-up-or-down-5m',
};

export const cryptoSeries = {
  btc: { hourly: 10114, daily: 41 },
  eth: { hourly: 10117, daily: 40 },
} as const;

export const shortcutFilters = {
  assets: ['Bitcoin', 'Ethereum', 'Solana'],
  minimumLeadMs: 4 * 60 * 60 * 1000,
  maxRestores: 6,
};
