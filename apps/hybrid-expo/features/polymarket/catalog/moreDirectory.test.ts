import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient } from '@polymarket/client';
import { categories, changePins, directory, includesCategory, readPins, savePins, topicTags, validPins } from './moreDirectory';
import { calendarPage } from './calendar';
import { calendarGroup, scopeTag, searchPage, searchScopes } from './universalSearch';
import { client } from './client';
import { cleanCriteria } from './savedSearches';
import { defaults } from './marketFinder';

test('every category and topic maps to an exact venue slug shared by search and the calendar', async t => {
  assert.deepEqual(categories.map(id => directory[id].name), [
    'Finance & Business', 'Economy', 'Weather & Climate', 'Technology & AI', 'Culture & Entertainment',
    'Science & Space', 'Gaming', 'Esports', 'Mentions', 'Legal & Courts', 'Social & Internet',
  ]);
  const requested: (string | null)[] = [];
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    requested.push(url.searchParams.get('tag_slug'));
    return Response.json({ events: [] });
  } });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const signal = new AbortController().signal;
  for (const scope of categories) {
    assert.ok(searchScopes.includes(scope));
    const empty = await searchPage({ text: '', shortcut: null, scope }, undefined, signal);
    assert.deepEqual(empty.groups, []);
    assert.equal(requested.at(-1), directory[scope].tag);
    for (const [name, slug] of Object.entries(topicTags(scope))) {
      assert.equal(scopeTag(scope, name), slug);
      assert.ok(includesCategory(scope, new Set([slug])));
    }
  }
  await searchPage({ text: '', shortcut: null, scope: 'Technology', topic: 'AI rankings' }, undefined, signal);
  assert.equal(requested.at(-1), 'ai-rankings');
  assert.equal(scopeTag('Technology', 'unexpected'), 'tech');
  assert.equal(includesCategory('Technology', new Set(['weather'])), false);
  const criteria = { scope: 'Technology' as const, text: '', finder: defaults(), topic: 'AI rankings' };
  assert.deepEqual(cleanCriteria(criteria), criteria);
  assert.throws(() => cleanCriteria({ ...criteria, scope: 'Politics' }));
});

test('an exact alias keeps both side IDs, a different topic cannot admit the event', async () => {
  const sdk = createPublicClient({ fetch: async () => Response.json({ events: [{
    id: '71', title: 'Company launch', tags: [{ id: '23', slug: 'business', label: 'Business' }],
    active: true, closed: false, markets: [{
      id: '88', question: 'Launch on Friday?', active: true, closed: false, acceptingOrders: true,
      conditionId: '0x' + '2'.repeat(64), version: 'v2', outcomes: ['Yes', 'No'],
      positionIds: ['111', '222'], clobTokenIds: ['333', '444'], outcomePrices: ['0.1', '0.9'],
    }],
  }] }) });
  const [event] = (await sdk.listEvents({ closed: false }).firstPage()).items;
  const group = calendarGroup(event, 'Finance', new Date());
  assert.deepEqual(group?.lines[0].choices.map(c => c.target?.assetId), ['111', '222']);
  assert.equal(calendarGroup(event, 'Finance', new Date(), 'IPOs'), null);
});

test('a long rail keeps stable unique IDs, removes stale pins and supports first, step and unpin', () => {
  const pins = validPins(['Discover', null, 'Unknown', ...categories, 'Finance']);
  assert.deepEqual(pins, categories);
  const first = changePins(pins, 'Internet', 'first');
  assert.equal(first[0], 'Internet');
  assert.deepEqual(changePins(changePins(first, 'Internet', 'down'), 'Internet', 'up'), first);
  assert.deepEqual(changePins(first, 'Internet', 'toggle'), pins.slice(0, -1));
});

test('durable guest and wallet keys survive restart and a failed save without leaking queued writes', async () => {
  const rows = new Map<string, string>();
  let resume!: () => void;
  let fail = false;
  const store = {
    getItem: async (key: string) => rows.get(key) ?? null,
    async setItem(key: string, value: string) {
      if (fail) throw Error('Read-only storage');
      if (value.includes('Weather')) await new Promise<void>(resolve => { resume = resolve; });
      rows.set(key, value);
    },
  };
  const a = savePins(store, 'ACCOUNT', ['Weather']);
  const b = savePins(store, 'account', ['Finance', 'Technology']);
  const restore = readPins(store, 'account');
  await savePins(store, null, ['Mentions']);
  await savePins(store, 'second', ['Culture']);
  resume();
  await Promise.all([a, b]);
  assert.deepEqual(await restore, ['Finance', 'Technology']);
  fail = true;
  await assert.rejects(savePins(store, 'account', ['Legal']));
  assert.deepEqual(await readPins(store, 'ACCOUNT'), ['Finance', 'Technology']);
  fail = false;
  await savePins(store, 'ACCOUNT', ['Legal']);
  assert.deepEqual(await readPins(store, 'account'), ['Legal']);
  assert.deepEqual(await readPins(store, 'second'), ['Culture']);
  assert.deepEqual(await readPins(store, null), ['Mentions']);
});

test('typing in Calendar respects the saved topic inside the selected category', async t => {
  const events = ['ai-rankings', 'compute'].map((slug, n) => ({
    id: String(701 + n), title: 'Model ' + n, active: true, closed: false,
    tags: ['tech', slug].map((s, i) => ({ slug: s, label: s, id: String(i + 1) })),
    markets: [{ id: String(801 + n), question: 'Will this model launch?', active: true, closed: false,
      acceptingOrders: true, conditionId: '0x' + String(n + 1).repeat(64), version: 'v2',
      outcomes: ['Yes', 'No'], positionIds: ['101' + n, '202' + n], clobTokenIds: ['303' + n, '404' + n],
      outcomePrices: ['0.6', '0.4'] }],
  }));
  const sdk = createPublicClient({ fetch: async () => Response.json({ events, pagination: { hasMore: false, totalResults: 2 } }) });
  t.mock.method(client, 'search', sdk.search);
  const result = await calendarPage('search', {
    scope: 'Technology', topic: 'AI rankings', text: 'model', milestone: 'all',
    finder: { ...defaults(), window: 'weekend', sort: 'soon' },
  }, Date.now(), undefined, new AbortController().signal);
  assert.deepEqual(result.groups.map(g => g.id), ['701']);
});
