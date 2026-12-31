import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carouselIndex, developingStory, feedTabKey, isFeedHydration, isFeedV5Enabled, restoreFeedTab, slideTag, todaySlideLayout, todaySlides } from './feed-home';
import type { FeedItem, StorySummary } from './feed.types';

test('a cold route can outlive wallet hydration without crossing users, wallets or a sign-out', () => {
  const guest = 'feed.visit.v1:live::guest';
  const signedIn = 'feed.visit.v1:live::did:privy:a';
  const ready = 'feed.visit.v1:live:wallet:did:privy:a';
  assert.equal(isFeedHydration(guest, signedIn), true);
  assert.equal(isFeedHydration(signedIn, ready), true);
  assert.equal(isFeedHydration(ready, guest), false);
  assert.equal(isFeedHydration(signedIn, guest), false);
  assert.equal(isFeedHydration(signedIn, 'feed.visit.v1:live:wallet:did:privy:b'), false);
  assert.equal(isFeedHydration(ready, 'feed.visit.v1:live:other:did:privy:a'), false);
  assert.equal(isFeedHydration('feed.visit.v1:live:wallet:guest', ready), true);
  assert.equal(isFeedHydration('feed.visit.v1:live:wallet:guest', 'feed.visit.v1:live:other:did:privy:a'), false);
  assert.equal(isFeedHydration(ready, 'feed.visit.v1:live:wallet:did:privy:b'), false);
  assert.equal(isFeedHydration(ready, 'feed.visit.v1:live:wallet:guest'), false);
});

test('Feed V5 requires an explicit opt-in and preserves the account preference on rollback', async () => {
  for (const value of ['false', '', '1', 'TRUE', 'malformed']) assert.equal(isFeedV5Enabled(value), false);
  assert.equal(isFeedV5Enabled('true'), true);
  const account = 'feed.visit.v1:live:wallet:a';
  const old = feedTabKey(account, false)!;
  const current = feedTabKey(account, true)!;
  const values = new Map([[old, 'Latest']]);
  const read = async (key: string) => values.get(key) ?? null;
  assert.equal(await restoreFeedTab(account, true, read), 'Stories');
  assert.equal(await restoreFeedTab(account, false, read), 'Latest');
  values.set(old, 'Calendar');
  assert.equal(await restoreFeedTab(account, true, read), 'Calendar');
  values.set(current, 'Activity');
  assert.equal(await restoreFeedTab(account, true, read), 'Activity');
  assert.equal(await restoreFeedTab(account, false, read), 'Calendar');
  assert.equal(await restoreFeedTab('feed.visit.v1:live:wallet:b', true, read), 'Stories');
  assert.equal(feedTabKey('feed.visit.v1:live::guest', true), null);
  values.set(current, 'invalid');
  assert.equal(await restoreFeedTab(account, true, read), 'Stories');
  assert.equal(await restoreFeedTab(account, true, async () => { throw Error('storage'); }), 'Stories');
});

const row = (id: number, minutesAgo: number): FeedItem => ({
  id: String(id),
  category: 'feed',
  createdAt: new Date(Date.UTC(2026, 9, 30, 12, 0) - minutesAgo * 60_000).toISOString(),
  headline: `Report ${id}`,
  description: 'Published report',
  actions: [],
});

const story = (slug: string, hoursAgo: number): StorySummary => ({
  storySlug: slug,
  name: `Story ${slug}`,
  latestDevelopment: 'Latest development',
  eventCount: 3,
  updatedAt: new Date(Date.UTC(2026, 9, 30, 12, 0) - hoursAgo * 3_600_000).toISOString(),
  imageUrl: null,
  imageKind: null,
  imageAttribution: null,
  markets: [],
});

test('todaySlides sorts newest first with the API id tiebreak and caps at five', () => {
  // Rows 4 and 6 share a publication time: id descending keeps 6 ahead of 4.
  const items = [row(1, 300), row(2, 60), row(3, 120), row(4, 10), row(5, 30), row(6, 10)];
  const slides = todaySlides(items);
  assert.deepEqual(slides.map((item) => item.id), ['6', '4', '5', '2', '3']);
  assert.equal(slides.length, 5);
  // The source list is never reordered in place.
  assert.deepEqual(items.map((item) => item.id), ['1', '2', '3', '4', '5', '6']);
});
test('todaySlides keeps short lists as their same rows in newest-first order', () => {
  const items = [row(2, 120), row(1, 60)];
  const slides = todaySlides(items);
  assert.equal(slides.length, 2);
  assert.equal(slides[0], items[1]);
  assert.equal(slides[1], items[0]);
});
test('todaySlides on an empty list stays empty', () => {
  assert.deepEqual(todaySlides([]), []);
});

test('slideTag renames the generic feed category and capitalises the rest', () => {
  assert.equal(slideTag(row(1, 0)), 'Latest');
  assert.equal(slideTag({ ...row(1, 0), category: 'macro' }), 'Macro');
  assert.equal(slideTag({ ...row(1, 0), category: 'bitcoin' }), 'Bitcoin');
  assert.equal(slideTag({ ...row(1, 0), category: 'deFi' }), 'DeFi');
});

test('carouselIndex rounds the swipe offset and clamps to the slide range', () => {
  assert.equal(carouselIndex(0, 320, 5), 0);
  assert.equal(carouselIndex(320, 320, 5), 1);
  assert.equal(carouselIndex(340, 320, 5), 1);
  assert.equal(carouselIndex(480, 320, 5), 2);
  assert.equal(carouselIndex(4000, 320, 5), 4);
  assert.equal(carouselIndex(-50, 320, 5), 0);
});
test('carouselIndex falls back to zero for unusable widths or counts', () => {
  assert.equal(carouselIndex(100, 0, 5), 0);
  assert.equal(carouselIndex(100, -2, 5), 0);
  assert.equal(carouselIndex(100, 320, 0), 0);
});

const now = new Date('2026-10-30T12:00:00Z');

const pictured = { ...row(1, 0), imageUrl: 'https://example.com/picture.png', imageKind: 'content' as const };

test('todaySlideLayout picks the image card when a picture is set', () => {
  assert.deepEqual(todaySlideLayout(pictured), { variant: 'image', headlineLines: 2, summaryLines: 2 });
});
test('todaySlideLayout picks the text-only card without a picture', () => {
  assert.deepEqual(todaySlideLayout({ ...pictured, imageUrl: null }), { variant: 'text', headlineLines: 3, summaryLines: 6 });
  assert.deepEqual(todaySlideLayout({ ...pictured, imageKind: null }), { variant: 'text', headlineLines: 3, summaryLines: 6 });
});
test('todaySlideLayout falls back to text-only when the picture failed', () => {
  assert.deepEqual(todaySlideLayout(pictured, true), { variant: 'text', headlineLines: 3, summaryLines: 6 });
});

test('developingStory picks the most recently updated active story', () => {
  const stories = [story('older', 72), story('newer', 3)];
  assert.equal(developingStory(stories, now)?.storySlug, 'newer');
});
test('developingStory keeps stories older than 7 days and still prefers the newest', () => {
  assert.equal(developingStory([story('stale', 24 * 8)], now)?.storySlug, 'stale');
  assert.equal(developingStory([story('stale', 24 * 8), story('fresh', 5)], now)?.storySlug, 'fresh');
  assert.equal(developingStory([story('older', 24 * 14), story('newest', 24 * 10)], now)?.storySlug, 'newest');
});
test('developingStory ignores invalid dates and lists without stories', () => {
  const broken = { ...story('broken', 3), updatedAt: 'not-a-date' };
  assert.equal(developingStory([broken], now), null);
  assert.equal(developingStory([broken, story('good', 5)], now)?.storySlug, 'good');
  assert.equal(developingStory([], now), null);
});
