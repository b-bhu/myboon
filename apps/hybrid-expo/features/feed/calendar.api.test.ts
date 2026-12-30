import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchCalendar, fetchCalendarHistory } from './calendar.api';

/** A complete /calendar/history answer the validator must accept (#703). */
const validHistory = {
  entity: { slug: 'us-cpi', name: 'US CPI' },
  markets: [{ symbol: 'BTC', displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 1 }],
  releases: [{
    date: '2026-11-12', startsAt: null, title: 'Inflation Rate YoY (Oct)', period: 'Oct',
    unit: null, actual: 3.1, estimate: 3.3, previous: 3.0, moves: [{ symbol: 'BTC', changePct: null }],
  }],
};

const calendarEnvelope = {
  range: { from: '2026-10-13', to: '2026-10-13', timeZone: 'UTC' as const },
  sources: [], status: 'ready' as const, partial: false, stale: false,
  generatedAt: '2026-10-13T12:00:00.000Z', nextRefreshAt: null,
};

const calendarEvent = {
  id: 'backpack:economic:5b5484444fc1a4ffb6901f23', type: 'economic' as const, title: 'Inflation Rate YoY (Oct)',
  date: '2026-10-13', startsAt: '2026-10-13T13:30:00.000Z', timePrecision: 'time' as const, source: 'backpack' as const,
  sourceUrl: 'https://backpack.exchange/stocks/calendar', entitySlug: 'us-cpi', country: 'US',
};

test('fetchCalendar keeps a verified storyTarget and drops a malformed one without failing the read', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({
      ...calendarEnvelope,
      events: [
        { ...calendarEvent, storyTarget: { entityId: '0f10c100-0000-7000-8000-0000000000c1', storySlug: 'us-cpi', itemId: '0f10c100-0000-7000-8000-0000000000a1' } },
        { ...calendarEvent, id: 'second', storyTarget: { entityId: '0f10c100-0000-7000-8000-0000000000c1', storySlug: 'us-cpi' } },
        { ...calendarEvent, id: 'bad', storyTarget: { storySlug: 'us-cpi' } },
        { ...calendarEvent, id: 'also-bad', storyTarget: 'us-cpi' },
      ],
    });
    const result = await fetchCalendar('2026-10-13', '2026-10-13');
    assert.deepEqual(result.events[0]?.storyTarget, {
      entityId: '0f10c100-0000-7000-8000-0000000000c1', storySlug: 'us-cpi', itemId: '0f10c100-0000-7000-8000-0000000000a1',
    });
    assert.deepEqual(result.events[1]?.storyTarget, {
      entityId: '0f10c100-0000-7000-8000-0000000000c1', storySlug: 'us-cpi',
    });
    assert.equal(result.events[2]?.storyTarget, undefined);
    assert.equal(result.events[3]?.storyTarget, undefined);
    assert.equal(result.events.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchCalendarHistory requests entity and before on /calendar/history', async () => {
  const originalFetch = globalThis.fetch;
  const originalBase = process.env.EXPO_PUBLIC_API_BASE_URL;
  const urls: string[] = [];
  try {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://feed-api.example.test';
    globalThis.fetch = async (input) => {
      urls.push(String(input));
      return Response.json(validHistory);
    };
    const result = await fetchCalendarHistory('us-cpi', '2026-12-10');
    assert.equal(urls[0], 'https://feed-api.example.test/calendar/history?entity=us-cpi&before=2026-12-10');
    assert.deepEqual(result, validHistory);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalBase === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = originalBase;
  }
});

test('enriched history requests the matching series and keeps only earlier releases, newest first', async () => {
  const original = globalThis.fetch;
  const release = validHistory.releases[0]!;
  const releases = ['2026-12-10', '2026-10-14', '2026-09-11', '2026-11-10', '2026-08-11', '2026-12-11']
    .map(date => ({ ...release, date, previous: 0, actual: null, reactions: [] }));
  try {
    globalThis.fetch = async url => {
      assert.match(String(url), /entity=us-cpi&before=2026-12-10&seriesId=economic$/);
      return Response.json({ ...validHistory, releases });
    };
    const history = await fetchCalendarHistory('us-cpi', '2026-12-10', undefined, 'economic');
    assert.deepEqual(history.releases.map(row => row.date), ['2026-11-10', '2026-10-14', '2026-09-11']);
    assert.equal(history.releases[0]?.previous, 0);
    assert.equal(history.releases[0]?.actual, null);
    globalThis.fetch = async () => Response.json({ ...validHistory, releases: [{ ...release, previous: '0' }] });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10', undefined, 'economic'));
  } finally {
    globalThis.fetch = original;
  }
});

test('fetchCalendarHistory rejects a malformed payload and a failing status', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // The envelope itself broken: releases not an array, entity without a slug.
    globalThis.fetch = async () => Response.json({ entity: { slug: 'us-cpi' }, markets: [], releases: 'nope' });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10'), /could not be loaded/);
    globalThis.fetch = async () => Response.json({ entity: {}, markets: [], releases: [] });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10'));

    // A release without a date, and a market column without a header.
    globalThis.fetch = async () => Response.json({ ...validHistory, releases: [{
      startsAt: null, title: 'CPI', unit: null, actual: 1, estimate: 1, moves: [],
    }] });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10'));
    globalThis.fetch = async () => Response.json({ ...validHistory, markets: [{ symbol: 'BTC' }] });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10'));
    // A moves list that is not an array.
    globalThis.fetch = async () => Response.json({ ...validHistory, releases: [{ ...validHistory.releases[0], moves: 'nope' }] });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10'));

    // Non-2xx statuses never satisfy the table, not even with a valid body.
    globalThis.fetch = async () => Response.json(validHistory, { status: 404 });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10'));
    globalThis.fetch = async () => Response.json({ error: 'Calendar history unavailable' }, { status: 503 });
    await assert.rejects(fetchCalendarHistory('us-cpi', '2026-12-10'), /could not be loaded/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
