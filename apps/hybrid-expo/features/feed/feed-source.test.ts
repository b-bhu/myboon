import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchFeedItems, reportSourceName } from './feed.api';

function update(id: string, publishedAt: string, sourceTitle?: string, imageUrl?: string | null) {
  return {
    id,
    entitySlug: id,
    entityName: id,
    entityType: 'asset',
    headline: id,
    whatHappened: 'Summary',
    howWeGotHere: `${id} background`,
    whatToWatch: `${id} next`,
    publishedAt,
    imageUrl,
    sources: sourceTitle === undefined ? [] : [{
      itemId: `${id}-source`,
      title: sourceTitle,
      link: `https://example.com/${id}`,
      occurredAt: publishedAt,
    }],
  };
}

test('report items keep a trimmed outlet and drop a blank, missing, or oversized source', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.match(url.pathname, /\/latest-updates$/);
    return Response.json({
      updates: [
        update('1', '2026-10-06T12:00:00Z', '  CoinDesk  ', 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png'),
        update('2', '2026-10-06T11:00:00Z', '   ', null),
        update('3', '2026-10-06T10:00:00Z', undefined, 'http://example.com/not-secure.png'),
        update('4', '2026-10-06T09:00:00Z', 'A'.repeat(121)),
      ],
    });
  };
  try {
    const items = await fetchFeedItems();
    assert.deepEqual(items.map((item) => item.sourceName), ['CoinDesk', null, null, null]);
    assert.equal(items[0]?.imageUrl, 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png');
    assert.equal(items[0]?.imageKind, 'content');
    assert.equal(items[0]?.howWeGotHere, '1 background');
    assert.equal(items[0]?.whatToWatch, '1 next');
    assert.equal(items[1]?.imageUrl, null);
    assert.equal(items[1]?.imageKind, null);
    assert.equal(items[2]?.imageUrl, null);
    assert.equal(reportSourceName(null), null);
    assert.equal(reportSourceName(12), null);
  } finally {
    globalThis.fetch = original;
  }
});

/** Every .ts(x) file under features/feed, nested directories included. */
function feedSourceFiles(): string[] {
  const root = fileURLToPath(new URL('.', import.meta.url).href);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
    }
  };
  walk(root);
  return files;
}

test('feed features read story prices and candles only from the MyBoon API', () => {
  const self = new URL('.', import.meta.url);
  const offenders = feedSourceFiles().filter((file) => {
    // This test names the forbidden modules itself, so it is skipped.
    if (file === fileURLToPath(import.meta.url)) return false;
    const source = readFileSync(file, 'utf8');
    return source.includes('@/features/perps/phoenix.api') || source.includes('api.hyperliquid.xyz');
  });
  assert.deepEqual(
    offenders.map((file) => relative(self.pathname, file)),
    [],
    'features/feed must not call Phoenix or Hyperliquid directly',
  );
});

test('Story reads only linked instruments and routes through verified destinations', () => {
  const root = fileURLToPath(new URL('.', import.meta.url).href);
  const screen = readFileSync(join(root, 'StoryScreen.tsx'), 'utf8');
  assert.doesNotMatch(screen, /topicMarket|\/markets\/phoenix/);
  assert.match(screen, /StoryDestinations/);
  assert.match(screen, /pickDetailMarket\(story\.markets, symbol\)/);
  assert.match(screen, /storyActionAsset\(market\)/);
  const market = readFileSync(join(root, 'components/StoryMarketsSection.tsx'), 'utf8');
  assert.match(market, /fetchMarkers\(story\.storySlug, market\.symbol/);
  // A stale quote must hide the current price without blocking independent closed history.
  assert.match(market, /price=\{hasPrice \? dollars\(market\.price!\) : '—'\}/);
  assert.match(market, /fetchStoryMarketCandles\(market\.symbol,/);
});

test('tiles keep lead previews in a vertical mosaic', () => {
  const root = fileURLToPath(new URL('.', import.meta.url).href);
  const source = readFileSync(join(root, 'components/TopicMosaic.tsx'), 'utf8');
  assert.doesNotMatch(source, /Gesture\.Pan/);
  assert.doesNotMatch(source, /setInterval|withTiming|heldMarket/);
  assert.match(source, /const shown = shownMarket\(story\)/);
  assert.match(source, /sparks\[shown\.symbol\]/);
  assert.match(source, /storyHref\(story\.storySlug, shown\?\.symbol \?\? null, story\.selectedItemId\)/);
  assert.match(source, /storyHref\(story\.storySlug, shown\?\.symbol \?\? null\)/);
  assert.match(source, /story\.latestDevelopment/);
  assert.match(source, /mosaicPages\(stories, true\)/);
  // Outside the compact layout only a lead preview may truncate.
  const legacy = source.slice(source.indexOf('function LegacyMosaic'));
  const limits = legacy.match(/.*numberOfLines.*/g) ?? [];
  assert.equal(limits.length, 1);
  assert.match(limits[0]!, /story\.latestDevelopment/);
  assert.match(source, /\{symbol\} <Text [^>]+>\{move\.text\}/);
  assert.match(source, /<Text style=\{styles.meta\}[^>]*>.*\{count\}<\/Text>/);
  assert.match(source, /accessibilityLabel=\{.*story\.name.*count/);
  assert.equal(source.includes('adjustsFontSizeToFit'), false);
});
