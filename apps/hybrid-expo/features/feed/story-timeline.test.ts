import assert from 'node:assert/strict';
import test from 'node:test';
import type { StoryMarker } from '@myboon/shared/stories';
import type { StoryEvent } from './feed.types';
import { mergeTimeline, reportHistory, timelinePage, timelinePageSize } from './story-timeline';

const event: StoryEvent = {
  id: 'joined', text: 'Development text', eventAt: '2026-12-10T10:00:00Z',
  imageUrl: null, imageKind: null, imageAttribution: null,
};
const marker = (i: number): StoryMarker => ({
  id: 'update:' + i, text: 'Update ' + i, kind: 'update', updateId: 'post-' + i,
  occurredAt: new Date(Date.parse('2026-12-14T18:00:00Z') - i * 60000).toISOString(),
});

test('report history keeps revisions intact across overlapping pages and preserves the time of a direct read', () => {
  const edited = { ...event, itemId: event.id!, revision: '9007199254740993',
    report: { itemId: event.id!, revision: '9007199254740993', headline: 'Edited', summary: 'Report' } };
  const stale = { ...edited, revision: '9007199254740992', report: null };
  const revoked = { ...edited, report: null, sources: [] };
  const newer = { ...event, id: undefined, eventAt: '2026-12-10T12:00:00Z' };
  const older = { ...event, id: 'earlier', eventAt: '2026-12-10T09:00:00Z' };
  assert.deepEqual(reportHistory([edited, newer, older, stale, newer]), [newer, edited, older]);
  assert.deepEqual(reportHistory([stale, edited, revoked]), [revoked]);
  assert.deepEqual(reportHistory([]), []);
});

test('a linked post preserves the development key, copy, timestamp and chronological position', () => {
  const linked = { ...marker(0), developmentId: event.id };
  const base = mergeTimeline([event], []);
  const rows = mergeTimeline([event, event], [linked, marker(1), linked]);
  assert.deepEqual(rows, [marker(1), { ...base[0], updateId: 'post-0' }]);
  assert.equal(rows[1]?.text, event.text);
  assert.equal(rows[1]?.occurredAt, event.eventAt);
  assert.equal(timelinePage(rows, null, linked).selectedId, 'development:joined');
  assert.equal(base[0]?.updateId, undefined);
});

test('marker-only events and legacy developments survive merges and duplicate IDs appear once', () => {
  const legacy = { ...event, id: undefined };
  const rows = mergeTimeline([legacy, { ...legacy, text: 'Another' }], [marker(1), marker(1)]);
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map(row => row.id)).size, 3);
  assert.deepEqual(rows.map(row => row.text), ['Update 1', 'Development text', 'Another']);
  assert.deepEqual(timelinePage([], 4, null).items, []);
});

test('a 1,656-marker chart stays bounded, newest first, with every row reachable', () => {
  const source = Array.from({ length: 1656 }, (_, i) => marker(i));
  const rows = mergeTimeline([], [...source].reverse());
  const seen: string[] = [];
  let page = timelinePage(rows, null, null);
  for (;;) {
    assert.ok(page.items.length <= timelinePageSize);
    seen.push(...page.items.map(row => row.id));
    if (!page.hasEarlier) break;
    page = timelinePage(rows, page.page + 1, null);
  }
  assert.deepEqual(seen, source.map(row => row.id));
  const oldest = rows.at(-1)!;
  const selected = timelinePage(rows, null, oldest);
  assert.equal(selected.page, page.page);
  assert.equal(selected.items.at(-1)?.id, selected.selectedId);
  assert.equal(timelinePage(rows, page.page - 1, oldest).page, page.page - 1);
  assert.equal(timelinePage(rows, 2, null).page, 2);
  assert.equal(timelinePage(rows.slice(0, 5), 2, null).page, 0);
});

test('the selected linked development stays visible across a server page merge', () => {
  const selected = { ...marker(0), developmentId: event.id };
  const markers = [selected, ...Array.from({ length: 45 }, (_, i) => marker(i + 1))];
  const before = timelinePage(mergeTimeline([], markers), null, selected);
  assert.equal(before.page, 0);
  const after = timelinePage(mergeTimeline([event], markers), null, selected);
  assert.equal(after.page, 2);
  assert.equal(after.items.at(-1)?.id, after.selectedId);
  assert.equal(after.items.at(-1)?.updateId, selected.updateId);
});

test('legacy selection survives head inserts without linking a simultaneous post by time or copy', () => {
  const legacy = { ...event, id: undefined };
  const selected = mergeTimeline([legacy], [])[0]!;
  const post = { ...marker(0), occurredAt: event.eventAt, text: event.text };
  const rows = mergeTimeline([{ ...legacy, text: 'Inserted' }, legacy], [post]);
  assert.equal(rows.length, 3);
  assert.equal(timelinePage(rows, null, selected).selectedId, selected.id);
  assert.equal(rows.find(row => row.id === selected.id)?.text, event.text);
  assert.equal(rows.find(row => row.id === selected.id)?.updateId, undefined);
  assert.deepEqual(rows.filter(row => row.updateId), [post]);
});
