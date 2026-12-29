// Keys are stable local IDs shared with Search. Labels are presentation only.
// Exact venue slugs, never event titles or publisher inventory.
export const directory = {
  Finance: { name: 'Finance & Business', tag: 'finance', topics: {
    Business: 'business', Stocks: 'stocks', Earnings: 'earnings', IPOs: 'ipos', Commodities: 'commodities',
  } },
  Economy: { name: 'Economy', tag: 'economy', topics: { Rates: 'fed-rates', Jobs: 'jobs', Inflation: 'inflation' } },
  Weather: { name: 'Weather & Climate', tag: 'weather', topics: {
    'Daily temperatures': 'daily-temperature', Climate: 'climate', Rainfall: 'rainfall', Snow: 'snow',
  } },
  Technology: { name: 'Technology & AI', tag: 'tech', topics: {
    AI: 'ai', 'AI rankings': 'ai-rankings', Technology: 'technology', Compute: 'compute',
  } },
  Culture: { name: 'Culture & Entertainment', tag: 'pop-culture', topics: {
    Movies: 'movies', Awards: 'awards', Music: 'music', Entertainment: 'entertainment',
  } },
  Science: { name: 'Science & Space', tag: 'science', topics: { Space: 'space', Launches: 'launches', Physics: 'physics' } },
  Gaming: { name: 'Gaming', tag: 'gaming', topics: { 'Video games': 'video-games', Steam: 'steam', Releases: 'game-releases' } },
  Esports: { name: 'Esports', tag: 'esports', topics: {
    'Counter-Strike': 'counter-strike-2', 'Dota 2': 'dota-2', Valorant: 'valorant', 'League of Legends': 'league-of-legends',
  } },
  Mentions: { name: 'Mentions', tag: 'mentions', topics: { Speeches: 'speeches', 'Earnings calls': 'earnings-calls', Mention: 'mention' } },
  Legal: { name: 'Legal & Courts', tag: 'courts', topics: {
    Law: 'law', Judicial: 'judicial', Legal: 'legal', 'Supreme Court': 'supreme-court',
  } },
  Internet: { name: 'Social & Internet', tag: 'social-media', topics: {
    Internet: 'internet', Social: 'social', Posts: 'tweets-markets', Creators: 'streamer',
  } },
} as const;
export type Category = keyof typeof directory;
export const categories = Object.keys(directory) as Category[];
export const isCategory = (value: unknown): value is Category =>
  typeof value === 'string' && Object.hasOwn(directory, value);
export const topicTags = (category: Category): Record<string, string> => directory[category].topics;
export function directoryTag(scope: Category, topic?: string) {
  const topics = topicTags(scope);
  return topic && Object.hasOwn(topics, topic) ? topics[topic] : directory[scope].tag;
}
export function includesCategory(scope: Category, tags: Set<string | undefined | null>, topic?: string) {
  if (tags.has(directoryTag(scope, topic))) return true;
  if (topic) return false;
  return tags.has(scope.toLowerCase()) || Object.values(topicTags(scope)).some(tag => tags.has(tag));
}

export function validPins(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.filter(isCategory))] : [];
}
export type PinAction = 'toggle' | 'first' | 'up' | 'down';
export function changePins(current: Category[], id: Category, action: PinAction): Category[] {
  const index = current.indexOf(id);
  const next = current.filter(value => value !== id);
  if (action === 'toggle') return index === -1 ? [...next, id] : next;
  if (index === -1) return current;
  const moveTo = action === 'first' ? 0 : Math.max(0, index + (action === 'up' ? -1 : 1));
  next.splice(moveTo, 0, id);
  return next;
}

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, data: string) => Promise<void>;
};
const keyFor = (wallet: string | null) =>
  'myboon:polymarket:pins:v1:' + (wallet ? 'wallet:' + wallet.toLowerCase() : 'guest');
// A remount can happen before the preceding write finishes.
const pending = new Map<string, Promise<void>>();
export async function readPins(store: Storage, wallet: string | null) {
  const key = keyFor(wallet);
  await pending.get(key)?.catch(() => {});
  const raw = await store.getItem(key);
  if (!raw) return [];
  return validPins(JSON.parse(raw));
}
export async function savePins(store: Storage, wallet: string | null, ids: Category[]) {
  const key = keyFor(wallet);
  const encoded = JSON.stringify(validPins(ids));
  const task = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(() => store.setItem(key, encoded));
  pending.set(key, task);
  try { await task; } finally { if (pending.get(key) === task) pending.delete(key); }
}
