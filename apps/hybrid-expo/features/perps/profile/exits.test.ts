import test from 'node:test';
import { checkExitSetup } from './exitSetup';
import assert from 'node:assert/strict';
import { protectedFixture as fixture, precision } from './fixtures';
import { rows, type Listing } from './model';
import {
  exitAction,
  setupRent,
  priceInput,
  switchInput,
  typeInput,
  existing,
  validate,
  request,
  verifyBuild,
  matches,
  reviewCandidate,
} from './exits';
const markets = new Map(['X', 'Y'].map((s) => [s, { precision } as Listing]));
for (const p of rows(fixture('A').accounts!, markets).positions) {
  test('Position exit draft and signing identity for ' + p.key, () => {
    const before = existing(p);
    assert.deepEqual(before, p.long ? { tp: '120', sl: '90' } : { tp: '80', sl: '110' });
    const clear = { tp: '', sl: '' };
    assert.equal(validate(p, clear, null), '');
    assert.match(validate(p, { ...before, sl: before.sl + '.00' }, 100), /Change/);
    assert.match(validate(p, { ...before, tp: '100' }, 100), /Take profit/);
    assert.match(validate(p, { ...before, sl: '100' }, 100), /Stop loss/);
    assert.match(validate(p, { ...before, tp: '120.01' }, 100), /multiple/);
    assert.match(validate(p, before, null), /current mark/);
    assert.equal(validate(p, { ...before, sl: p.long ? '99' : '101' }, 100), '');
    for (const field of ['tp', 'sl'] as const) {
      const fields = { ...before, [field]: '' };
      assert.equal(validate(p, fields, 100), '');
      const body = request('A', p, fields, '0');
      assert.equal(body.after[field], null);
      assert.equal(body.before[field], before[field]);
      const account = { authority: 'A', traderPdaIndex: 0, traderSubaccountIndex: p.child };
      verifyBuild(body, { account, exits: body });
      assert.throws(() => verifyBuild(body, { account, exits: { ...body, after: body.before } }));
      assert.throws(() =>
        verifyBuild(body, { account: { ...account, traderSubaccountIndex: 8 }, exits: body }),
      );
      assert.throws(() => verifyBuild(body, { account, exits: { ...body, sequence: '9' } }));
      assert.ok(!matches(p, p, fields));
    }
    assert.ok(matches(p, p, before));
    const next = { ...p, key: p.key + '1', sequence: p.sequence + '1' };
    assert.equal(matches(p, next, before), false);
    assert.equal(reviewCandidate(p, [next]), next);
    assert.equal(reviewCandidate(p, [p, next]), undefined);
    assert.equal(reviewCandidate(p, [{ ...next, entry: null }]), undefined);
    assert.equal(reviewCandidate(p, [{ ...next, positionLots: '999' }]), undefined);
    assert.equal(reviewCandidate(p, [{ ...next, child: 99 }]), undefined);
    assert.equal(reviewCandidate(p, [{ ...next, long: !p.long }]), undefined);
    assert.equal(reviewCandidate(p, [{ ...next, left: { ...next.left, price: null } }]), undefined);
    assert.ok(!matches(p, { ...p, positionLots: '999' }, before));
    assert.ok(!matches(p, undefined, before));
  });
}
test('Percentage exits use the ticket direction and tick without moving during renewal', () => {
  const tick = 10n ** 18n;
  const pct = switchInput(priceInput(''), 100, tick);
  for (const long of [true, false]) {
    for (const field of ['tp', 'sl'] as const) {
      const above = (field === 'tp') === long;
      const draft = typeInput(pct, '1', field, long, 100, tick, true);
      assert.equal(draft.price, above ? '101' : '99');
      assert.equal(typeInput(draft, '1.8', field, long, 110, tick, false).price, above ? '102' : '98');
      assert.equal(switchInput(draft, 110, tick).value, draft.price);
      assert.equal(typeInput(draft, '', field, long, 110, tick, false).price, '');
    }
  }
  assert.equal(switchInput(switchInput(priceInput('49356'), 49333, tick), 49555, tick).value, '49356');
});
test('TP/SL names only the selected actions and binds setup rent to the trader', () => {
  const blank = { tp: '', sl: '' },
    tp = { tp: '105', sl: '' },
    sl = { tp: '', sl: '95' },
    both = { tp: '105', sl: '95' };
  assert.equal(exitAction(blank, tp), 'place TP');
  assert.equal(exitAction(blank, sl), 'place SL');
  assert.equal(exitAction(blank, both), 'place TP and SL');
  assert.equal(exitAction(both, sl), 'remove TP');
  assert.equal(exitAction(both, blank), 'remove TP and SL');
  const info = {
    account: { authority: 'A', traderPdaIndex: 0, traderSubaccountIndex: 1 },
    rentLamports: '26000000',
  };
  assert.equal(setupRent(info, 'A', 1), '26000000');
  assert.throws(() => setupRent(info, 'A', 0));
});


test('setup retries transient reads, captures the cause and accepts zero rent', async () => {
  const logs: object[] = [];
  const replies = [
    Response.json({ code: 'RENT_UNAVAILABLE' }, { status: 503 }),
    Response.json({
      account: { authority: 'A', traderPdaIndex: 0, traderSubaccountIndex: 1 },
      rentLamports: '0',
    }),
  ];
  const rent = await checkExitSetup(
    'A',
    1,
    new AbortController().signal,
    async () => replies.shift()!,
    (d) => logs.push(d),
    async () => {},
  );
  assert.equal(rent, '0');
  assert.equal(logs.length, 1);
  assert.match(JSON.stringify(logs), /RENT_UNAVAILABLE/);
});

test('setup rejects mismatched accounts and permanent errors without retrying', async () => {
  for (const reply of [
    Response.json({ code: 'POSITION_CHANGED' }, { status: 409 }),
    Response.json({ rentLamports: '0' }),
  ]) {
    let count = 0;
    await assert.rejects(
      checkExitSetup(
        'A',
        1,
        new AbortController().signal,
        async () => {
          count++;
          return reply;
        },
        () => {},
        async () => {},
      ),
    );
    assert.equal(count, 1);
  }
});

test('setup stops on dismiss and bounds network retries', async () => {
  for (const cancel of [true, false]) {
    const ctrl = new AbortController();
    let count = 0;
    const result = checkExitSetup(
      'A',
      1,
      ctrl.signal,
      async () => {
        count++;
        throw Error();
      },
      () => {},
      async () => {
        if (cancel) ctrl.abort();
      },
    );
    if (cancel) assert.equal(await result, undefined);
    else await assert.rejects(result, /connection/);
    assert.equal(count, cancel ? 1 : 3);
  }
});
