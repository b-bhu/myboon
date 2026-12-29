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

// Exact SDK series slugs. Solana uses two different prefixes. Individual
// event slugs and series IDs always come from the venue, never this table.
export const fastIntervals = { '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 } as const;
export const fastAssets = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'XRP' } as const;
export const fastSeriesSlugs = {
  BTC: { '5m': 'btc-up-or-down-5m', '15m': 'btc-up-or-down-15m', '1h': 'btc-up-or-down-hourly',
    '4h': 'btc-up-or-down-4h', '1d': 'btc-up-or-down-daily' },
  ETH: { '5m': 'eth-up-or-down-5m', '15m': 'eth-up-or-down-15m', '1h': 'eth-up-or-down-hourly',
    '4h': 'eth-up-or-down-4h', '1d': 'eth-up-or-down-daily' },
  SOL: { '5m': 'sol-up-or-down-5m', '15m': 'sol-up-or-down-15m', '1h': 'solana-up-or-down-hourly',
    '4h': 'sol-up-or-down-4h', '1d': 'solana-up-or-down-daily' },
  XRP: { '5m': 'xrp-up-or-down-5m', '15m': 'xrp-up-or-down-15m', '1h': 'xrp-up-or-down-hourly',
    '4h': 'xrp-up-or-down-4h', '1d': 'xrp-up-or-down-daily' },
} satisfies Record<keyof typeof fastAssets, Record<keyof typeof fastIntervals, string>>;

export const shortcutFilters = {
  assets: ['Bitcoin', 'Ethereum', 'Solana'],
  minimumLeadMs: 4 * 60 * 60 * 1000,
  maxRestores: 6,
};
