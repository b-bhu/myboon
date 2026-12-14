import assert from 'node:assert/strict';
import test from 'node:test';
import { latestPreview } from './latest-preview';

const headline = 'SOL climbs above $60';

test('empty and duplicate leads leave no preview, even with later paragraphs', () => {
  for (const body of ['', '  ', headline, ' sol  climbs\nabove $60!  ', headline + '.\r\n \r\nLater context.']) {
    assert.equal(latestPreview(headline, body), null);
  }
});

test('a distinct opening paragraph retains its wording and stops before detail', () => {
  const lead = 'Orca recorded 17 hourly closes above that level. Volume doubled.';
  assert.equal(latestPreview(headline, lead + '\n\nLater context.'), lead);
});

test('a repeated headline can introduce a separate supporting sentence', () => {
  for (const lead of [headline + '.', headline + ' —', 'SOL   CLIMBS above $60:']) {
    assert.equal(latestPreview(headline, lead + ' Volume doubled.'), 'Volume doubled.');
  }
  assert.equal(latestPreview(headline, headline + ' — after the close.'), null);
  assert.equal(latestPreview(headline, headline + '. ' + headline + '.'), null);
});

test('a shared start never detaches a qualification or part of a price', () => {
  for (const lead of [headline + '.50.', headline + '0.', headline + ' before falling back.', 'SOL climbs above $6.0.']) {
    assert.equal(latestPreview(headline, lead), lead);
  }
});
