import assert from 'node:assert/strict';
import test from 'node:test';
import { STORY_GRAPH_HEIGHT, storyGraph, storyHitBox } from './story-market-plot.geometry';

const hourly = 3_600_000;
const candles = [0, 1, 3, 4, 6].map((hour, i) => ({
  timeMs: hour * hourly, open: 9, high: 11, low: 7, close: i % 2 ? 10 : 8, volume: 50,
}));

test('the whole price series aligns with the event rail and neither stroke nor fill bridges gaps', () => {
  for (const width of [280, 400]) {
    const graph = storyGraph(candles, 'line', width, hourly)!;
    assert.equal(graph.x(0), 18);
    assert.equal(graph.x(2), width / 2);
    assert.equal(graph.x(4), width - 18);
    assert.equal(graph.line.match(/M/g)?.length, 3);
    assert.equal(graph.line.match(/L/g)?.length, 2);
    assert.equal(graph.area.match(/Z/g)?.length, 2);
    assert.ok(graph.line.endsWith('h0.1'));
    assert.equal(graph.bars, null);
  }
});

test('candles preserve wick extremes, both directions and volume below the price plot', () => {
  const graph = storyGraph(candles, 'candles', 320, hourly)!;
  assert.ok(graph.y(11) > 0 && graph.y(11) < graph.y(7));
  assert.ok(graph.y(7) < STORY_GRAPH_HEIGHT - 16);
  assert.ok(graph.bars?.positive.includes('V') && graph.bars.negative.includes('V'));
  assert.ok(graph.volumes?.positive && graph.volumes.negative);
  assert.equal(graph.line, '');
  assert.equal(graph.area, '');
});

test('empty, unmeasured and single-price series need no invented history', () => {
  assert.equal(storyGraph([], 'line', 320, hourly), null);
  assert.equal(storyGraph(candles, 'line', 0, hourly), null);
  const graph = storyGraph([{ ...candles[0], volume: null }], 'line', 320, hourly)!;
  assert.equal(graph.x(0), 160);
  assert.ok(Number.isFinite(graph.y(8)));
  assert.equal(graph.volumes, null);
  assert.equal(graph.area, '');
});

test('even tightly packed edge targets stay separate, centered on their marker and inside the rail', () => {
  const width = 300;
  let right = 0;
  for (let x = 18; x <= width - 18; x += 44) {
    const box = storyHitBox(x, width);
    assert.ok(box.width >= 40 && box.left >= right);
    assert.equal(box.left + box.width / 2 + box.offset, x);
    right = box.left + box.width;
    assert.ok(right <= width);
  }
});
