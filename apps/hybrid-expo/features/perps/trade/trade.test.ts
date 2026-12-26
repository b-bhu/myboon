import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'buffer';
import bs58 from 'bs58';
import {
  initial,
  marginForSize,
  baseSize,
  grid,
  decimal,
  sizing,
  attach,
  trigger,
  percent,
  step,
  target,
  net,
  type Draft,
  type Intent,
} from './draft';
import { account, review, fresh, type Plan } from './review';
import { authorize, decode, readback, type Receipt } from './execution';
import { Session, type Client } from './session';
import { authority, other, L, S, market, response, snapshot, wire } from './fixture';

const tick = grid(market)!.tick;
const draft: Draft = { ...initial(market), isolated: '100', cross: '100', leverage: '5' };
test('both modes start at 1x and convert editable margin and size without changing collateral type', () => {
  assert.equal(initial(market).leverage, '1');
  for (const marginMode of ['isolated', 'cross'] as const) {
    const d = { ...draft, marginMode };
    assert.equal(marginForSize('500', '5'), '100');
    assert.equal(marginForSize('0.01', '5', '50000'), '100');
    assert.equal(baseSize(target(d), '50000'), '0.01');
    assert.equal(marginForSize('10', '3'), '3.333333');
    assert.equal(marginForSize('1', '5', ''), '0');
    assert.throws(() => sizing({ ...d, leverage: '11' }, market, authority));
    const i = sizing({ ...d, leverage: '2' }, market, authority);
    assert.equal(i.notionalUsd, marginMode === 'cross' ? '200' : undefined);
    assert.equal(i.marginUsdc, marginMode === 'cross' ? undefined : '100');
    assert.equal(i.leverage, marginMode === 'cross' ? undefined : 2);
  }
});
const P = { ...L, takeProfit: '52000', stopLoss: '48000' };
test('T02 T07 T08 T09 T13 T14 · draft precision, sizing and passive ticks', () => {
  assert.equal(decimal(tick), '0.1');
  assert.equal(
    decimal(grid({ ...market, precision: { ...market.precision, baseLotsDecimals: -2 } })!.tick),
    '0.0000001',
  );
  assert.equal(initial({ ...market, maxLeverage: 3 }).leverage, '1');
  assert.equal(initial(market).isolated, '');
  assert.equal(draft.long, '49999.9');
  assert.equal(draft.short, '50000');
  assert.equal(step('50001.2', tick, -1), '50001.1');
  assert.equal(step('49999.9', tick, 1), '50000');
  assert.equal(initial({ ...market, bestBid: undefined, markPrice: null }).long, '');
  for (const n of ['', '0', '-1', '1e4', '1.1.1', '1.0000001', '10.', '9007199255'])
    assert.throws(() => sizing({ ...draft, isolated: n }, market, authority));
  assert.equal(sizing({ ...draft, isolated: '100.000001' }, market, authority).marginUsdc, '100.000001');
  assert.throws(() =>
    sizing(
      { ...draft, marginMode: 'cross' },
      { ...market, metadata: { ...market.metadata, isolatedOnly: true } },
      authority,
    ),
  );
  assert.throws(() => sizing({ ...draft, long: '50001.25' }, market, authority));
  for (const leverage of ['1', '5', '10'])
    assert.equal(decimal(target({ ...draft, leverage })), String(Number(leverage) * 100));
});
test('T05 T10 T11 T12 T15 T16 T28 · readiness, all combinations, lots and net effects', () => {
  for (const status of ['restricted', 'unregistered', 'activation_required', 'unknown'])
    assert.throws(() => account({ ...snapshot(), status }, authority));
  for (const availableMarginUsd of [null, 0]) {
    const s = snapshot();
    s.accounts[0].availableMarginUsd = availableMarginUsd;
    assert.throws(() => account(s, authority));
  }
  assert.throws(() => account(snapshot(), other));
  assert.throws(() => fresh(800, 833));
  for (const side of ['long', 'short'] as const)
    for (const orderType of ['market', 'limit'] as const)
      for (const marginMode of ['isolated', 'cross'] as const) {
        const i = sizing({ ...draft, side, orderType, marginMode }, market, authority);
        assert.deepEqual(i, {
          authority,
          symbol: 'BTC',
          side,
          marginMode,
          orderType,
          ...(marginMode === 'cross' ? { notionalUsd: '500' } : { marginUsdc: '100', leverage: 5 }),
          ...(orderType === 'market' ? { slippageBps: 50 } : { limitPrice: draft[side] }),
        });
        assert.equal(review(response(i), i, market, snapshot()).lots, 100);
      }
  assert.throws(() =>
    sizing({ ...draft, side: 'short', marginMode: 'cross', cross: '4.99', leverage: '1' }, market, authority),
  );
  for (const [amount, count] of [
    ['503', 100],
    ['5', 1],
  ] as const) {
    const i = { ...S, notionalUsd: amount };
    assert.equal(review(response(i), i, market, snapshot()).lots, count);
    assert.throws(() => review(response(i), i, { ...market, minOrderSize: '1' }, snapshot()));
  }
  for (const [prior, after, word] of [
    [-300, -200, 'Reduce'],
    [-100, 0, 'Close'],
    [-40, 60, 'Flip'],
    [300, 400, 'Add'],
  ] as const) {
    for (const sign of [1, -1])
      assert.equal(
        net(prior * sign, sign * 100),
        word + ' if filled · ' + prior * sign + ' → ' + after * sign + ' signed lots',
      );
  }
  const malformed = snapshot();
  malformed.accounts[0].positions = [{ symbol: 'BTC', basePositionLots: '?' }];
  assert.throws(() => review(response(S), S, market, malformed));
});
test('T17–T26 · both sides, all subsets, absolute triggers, mismatch rejection', () => {
  for (const intent of [L, S])
    for (const tp of [true, false])
      for (const sl of [true, false]) {
        const d: Draft = {
          ...draft,
          side: intent.side,
          takeProfit: { value: tp ? '4' : '', unit: '%' },
          stopLoss: { value: sl ? '4' : '', unit: '%' },
        };
        const i = attach(d, intent, '50000', tick);
        const buy = intent === L;
        assert.equal(i.takeProfit, tp ? (buy ? '52000' : '48000') : undefined);
        assert.equal(i.stopLoss, sl ? (buy ? '48000' : '52000') : undefined);
        const terms = review(response(i), i, market, snapshot());
        if (tp) assert.match(terms.rows.TP, buy ? /51870/ : /48120/);
        if (sl) assert.match(terms.rows.SL, buy ? /43200/ : /57200/);
        if (tp || sl) assert.match(terms.rows.Collection, /26000000/);
      }
  assert.equal(percent('52000', '50000'), '4');
  assert.equal(
    trigger({ ...draft, takeProfit: { unit: '%', value: '1' } }, 'takeProfit', '50001.2', tick),
    '50501.2',
  );
  for (const takeProfit of ['0', '50000', '49999', '50000.01'])
    assert.throws(() => attach({ ...draft, takeProfit: { unit: '$', value: takeProfit } }, L, '50000', tick));
  const bad = { ...P, takeProfit: '50250' };
  assert.throws(() => review(response(bad), bad, market, snapshot()));
  const s = snapshot();
  s.accounts[0].positions = [{ symbol: 'BTC', basePositionLots: '300' }];
  const add = {
    ...P,
    marginMode: 'cross' as const,
    marginUsdc: undefined,
    leverage: undefined,
    notionalUsd: '500',
  };
  assert.match(review(response(add, 0, 300), add, market, s).rows.Protection, /100 new lots.*300/);
  for (const change of [
    { trader: other },
    { side: 'short' },
    { feePayer: other },
    { assetId: 2 },
    { symbol: 'ETH' },
    { lots: 90 },
    { attachment: 'parent' },
    { subaccountIndex: 2 },
    { collection: other },
    { priorLots: 1 },
    { status: 'submitted' },
  ]) {
    const r = response(P);
    Object.assign(r.preview.protection, change);
    assert.throws(() => review(r, P, market, snapshot()));
  }
  for (const change of [
    { side: 'buy' },
    { direction: 'less' },
    { triggerUsd: '52001' },
    { orderKind: 'limit' },
    { kind: 'stopLoss' },
    { reduceOnly: false },
  ]) {
    const r = response(P);
    Object.assign((r.preview.protection as Plan).legs[0], change);
    assert.throws(() => review(r, P, market, snapshot()));
  }
  for (const kind of ['missing', 'none', 'extra', 'remove']) {
    const r = response(P),
      plan = r.preview.protection as Plan;
    if (kind === 'extra') plan.legs.push(plan.legs[0]);
    if (kind === 'remove') plan.legs.pop();
    if (kind === 'none') r.preview.protection = 'none';
    if (kind === 'missing') Reflect.deleteProperty(r.preview, 'protection');
    assert.throws(() => review(r, P, market, snapshot()));
  }
});

const rpc = {
  getSlot: async () => 810,
  getBlockHeight: async () => 900,
  sendRawTransaction: async () => {
    throw Error('inert');
  },
};
test('T32 T33 T35 T37 · v0, payer, malformed messages, cancellation, exact signing and ambiguous send', async () => {
  const b = response(P);
  const terms = review(b, P, market, snapshot());
  // Golden vector from the Rise 0.16.2 SDK in the protected contract worktree.
  assert.notEqual(terms.plan, 'none');
  assert.equal((terms.plan as Plan).trader, '6eHpVrGREfAQWDZ3y7HAi6HkdMDitbRP4Z1o9TVrvfqu');
  assert.equal((terms.plan as Plan).collection, 'CSF8SfSVe9Y6Ed7xybdpUiVFCDzGVyx1mCcistSmtbb');
  const bytes = Buffer.from(decode(b, authority).message.serialize());
  for (const raw of [
    '!',
    b.unsignedTransaction.slice(0, -12),
    wire(other),
    wire(authority, true),
    wire(authority, false, true),
    b.unsignedTransaction + '=',
  ]) {
    assert.throws(() => decode({ ...b, unsignedTransaction: raw }, authority));
  }
  assert.throws(() => decode({ ...b, requiredSigners: [other] }, authority));
  const events: string[] = [];
  const sig = bs58.encode(new Uint8Array(64).fill(3));
  await assert.rejects(
    authorize(
      b,
      terms,
      'BTC',
      authority,
      {
        ...rpc,
        sendRawTransaction: async () => {
          events.push('send');
          throw Error();
        },
      },
      async (tx) => {
        events.push('wallet');
        assert.deepEqual(Buffer.from(tx.message.serialize()), bytes);
        tx.signatures[0].fill(3);
        return tx;
      },
      () => true,
      async (r) => {
        assert.equal(r.signature, sig);
        events.push('saved');
      },
    ),
    /outcome unknown/,
  );
  assert.deepEqual(events, ['wallet', 'saved', 'send']);
  for (const variant of ['reject', 'expired', 'closed', 'modified']) {
    let calls = 0;
    await assert.rejects(
      authorize(
        b,
        terms,
        'BTC',
        authority,
        { ...rpc, getBlockHeight: async () => (variant === 'expired' ? 1001 : 900) },
        async (tx) => {
          calls++;
          if (variant === 'reject') throw Error();
          tx.message.recentBlockhash = other;
          tx.signatures[0].fill(4);
          return tx;
        },
        () => variant !== 'closed',
        async () => assert.fail(),
      ),
    );
    assert.equal(calls, variant === 'expired' || variant === 'closed' ? 0 : 1);
  }
});
test('T38–T41 · transaction, net position and observed conditional states are independent', () => {
  const r: Receipt = {
    signature: 'fixture',
    index: 0,
    protected: true,
    trader: other,
    symbol: 'BTC',
    lots: 100,
  };
  const s = snapshot();
  s.confirmation = 'finalized';
  assert.match(readback(s, r).join(' '), /finalized.*Fill unverified.*unknown/);
  for (const status of ['unknown', 'submitted', 'absent']) {
    s.protection = { status };
    assert.match(readback(s, r).join(' '), new RegExp(status));
  }
  for (const [attachment, lots] of [
    ['resting', 0],
    ['partial', 40],
    ['detached', 100],
    ['detached', 40],
  ] as const) {
    s.protection = {
      status: 'confirmed',
      trader: other,
      symbol: 'BTC',
      attachment,
      lots,
      conditionalId: '55',
      parent: '789',
      legs: [{ kind: 'takeProfit', status: 'confirmed', lots }],
    };
    assert.match(readback(s, r).join(' '), new RegExp(attachment + '.*' + lots + '/100.*55.*789'));
    s.protection.status = 'incomplete';
    s.protection.legs!.push({ kind: 'stopLoss', status: 'absent', lots: 0 });
    assert.match(readback(s, r).join(' '), /incomplete.*SL absent/);
  }
});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function harness() {
  const state = snapshot(),
    calls: string[] = [],
    requests: Intent[] = [];
  let saved: Receipt | null = null;
  const api: Client = {
    load: async () => saved,
    save: async (r) => {
      const before = saved;
      saved = r;
      return async () => {
        saved = before;
      };
    },
    read: async (signature) => {
      calls.push(signature ? 'signature' : 'account');
      return structuredClone(state);
    },
    preview: async (i) => {
      requests.push(i);
      return response(i);
    },
    build: async (i) => {
      calls.push('build');
      state.pending = { kind: 'order', expiry: 1000 };
      return response(i);
    },
  };
  const create = () =>
    new Session(
      market,
      authority,
      api,
      {
        ...rpc,
        sendRawTransaction: async () => {
          calls.push('send');
          throw Error('ambiguous');
        },
      },
      async (tx) => {
        calls.push('wallet');
        tx.signatures[0].fill(4);
        return tx;
      },
    );
  return { state, calls, requests, api, create };
}
test('opening and editing never preview; a completed Short hold quotes and submits once', async () => {
  const { create, requests, calls } = harness();
  const session = create();
  const stop = session.start(() => {}, true);
  try {
    await sleep(360);
    assert.equal(session.state.stage, 'ready');
    assert.equal(requests.length, 0);
    session.edit({ ...draft, side: 'short', orderType: 'market' });
    await sleep(360);
    assert.equal(requests.length, 0);
    assert.deepEqual(calls, ['account']);
    await Promise.all([session.hold(), session.hold()]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].side, 'short');
    assert.deepEqual(
      calls.filter((x) => ['build', 'wallet', 'send'].includes(x)),
      ['build', 'wallet', 'send'],
    );
  } finally {
    stop();
  }
});
for (const marginMode of ['isolated', 'cross'] as const)
  for (const side of ['long', 'short'] as const)
    for (const orderType of ['market', 'limit'] as const)
      for (const exits of ['none', 'TP', 'SL', 'TP+SL']) {
        test('2x simulated submission ' + [marginMode, side, orderType, exits].join(' '), async () => {
          const { create, api, calls, state, requests } = harness();
          const session = create();
          const stop = session.start(() => {});
          try {
            await sleep(0);
            const read = api.read;
            api.read = async (signature) => {
              if (signature) {
                state.confirmation = 'finalized';
                state.pending = null;
              }
              return read(signature);
            };
            session.edit({
              ...draft,
              isolated: '10',
              cross: '10',
              leverage: '2',
              marginMode,
              side,
              orderType,
              takeProfit: { unit: '%', value: exits.includes('TP') ? '4' : '' },
              stopLoss: { unit: '%', value: exits.includes('SL') ? '4' : '' },
            });
            assert.equal(requests.length, 0);
            await session.hold();
            assert.equal(session.state.outcome, 'placed', session.state.error ?? session.state.notice);
            assert.equal(session.state.checkExits, exits !== 'none');
            assert.equal(calls.filter((c) => c === 'send').length, 1);
            const request = requests.at(-1)!;
            assert.equal(!!request.takeProfit, exits.includes('TP'));
            assert.equal(!!request.stopLoss, exits.includes('SL'));
            assert.equal(request.notionalUsd ?? String(Number(request.marginUsdc) * request.leverage!), '20');
            await session.hold();
            assert.equal(calls.filter((c) => c === 'send').length, 1);
          } finally {
            stop();
          }
        });
      }
test('unknown and failed sends never display success or resubmit', async () => {
  for (const confirmation of [null, 'failed'] as const) {
    const { state, create, calls } = harness();
    const session = create();
    const stop = session.start(() => {});
    try {
      await sleep(0);
      state.confirmation = confirmation;
      session.edit(draft);
      await session.hold();
      assert.equal(session.state.outcome, confirmation ? 'failed' : 'confirming');
      await session.hold();
      assert.equal(calls.filter((c) => c === 'send').length, 1);
    } finally {
      stop();
    }
  }
});
const protectedDraft: Draft = {
  ...draft,
  orderType: 'market',
  takeProfit: { value: '4', unit: '%' },
  stopLoss: { value: '4', unit: '%' },
};
test('T21 T22 T27 T30 T31 T34 T36 T37 · real session ordering, pending recovery and single flight', async () => {
  for (const variant of [
    'unsupported',
    'stale',
    'unchanged',
    'changed',
    'closed',
    'simulation',
    'mismatch',
    'missingPreview',
  ]) {
    const { state, api, calls, requests, create } = harness();
    const session = create();
    const stop = session.start(() => {});
    await sleep(0);
    const build = api.build,
      preview = api.preview;
    api.preview = async (i) => {
      const r = await preview(i);
      if (i.takeProfit && variant === 'unsupported') throw Error('ATTACHED_EXITS_UNSUPPORTED');
      if (i.takeProfit && variant === 'missingPreview') r.preview.protection = 'none';
      if (variant === 'stale' && i.marginUsdc === '100') await sleep(430);
      return r;
    };
    api.build = async (i) => {
      const r = await build(i);
      if (variant === 'closed') await sleep(15);
      if (variant === 'simulation') throw Error('SIMULATION_FAILED_REFRESH');
      if (variant === 'changed') r.preview.projectedGrossLeverage = 6;
      if (variant === 'mismatch') r.preview.protection = 'none';
      return r;
    };
    session.edit(protectedDraft);
    await sleep(340);
    assert.equal(requests.length, 0);
    assert.equal(session.state.stage, 'ready');
    const first = session.hold();
    await session.hold();
    if (variant === 'stale') {
      await sleep(5);
      session.interrupt();
      session.edit({ ...protectedDraft, isolated: '200' });
      await first;
      assert.equal(session.state.quote, undefined);
      assert.equal(session.state.draft.isolated, '200');
      assert.ok(!calls.includes('build'));
      stop();
      continue;
    }
    if (variant === 'closed') {
      await sleep(2);
      stop();
    }
    await first;
    assert.deepEqual(requests, [L, P]);
    if (variant === 'unsupported' || variant === 'missingPreview') {
      assert.ok(session.state.error);
      assert.ok(!calls.includes('build'));
      assert.equal(session.state.draft.takeProfit.value, '4');
      stop();
      continue;
    }
    assert.equal(calls.filter((e) => e === 'build').length, 1);
    if (variant !== 'unchanged') assert.ok(!calls.includes('wallet'));
    if (variant === 'unchanged' || variant === 'changed') {
      if (variant === 'changed') {
        assert.ok(!calls.includes('wallet'));
        await session.hold();
      }
      await sleep(8);
      assert.equal(calls.filter((e) => e === 'wallet').length, 1);
      assert.equal(calls.filter((e) => e === 'send').length, 1);
      assert.equal(calls.at(-1), 'signature');
      stop();
      const reopened = create();
      const dismiss = reopened.start(() => {});
      await sleep(1);
      assert.equal(calls.at(-1), 'signature');
      assert.equal(reopened.state.stage, 'blocked');
      state.pending = null;
      await reopened.refresh();
      assert.equal(reopened.state.stage, 'editing');
      dismiss();
    } else {
      assert.equal(calls.at(-1), 'account');
      assert.ok(!calls.includes('wallet'));
      stop();
    }
  }
});

test('T05 T11 T28 T34 T35 · blocked, recovery, server refusals and unsigned reservation', async () => {
  const { state, create, api, calls } = harness();
  state.pending = { kind: 'order', expiry: 100 };
  const session = create();
  const stop = session.start(() => {});
  await sleep(2);
  assert.equal(session.state.stage, 'blocked');
  await session.refresh();
  assert.equal(session.state.stage, 'blocked');
  state.pending = null;
  await session.refresh();
  assert.equal(session.state.stage, 'editing');
  for (const reason of [
    'LEVERAGE_TIER',
    'INSUFFICIENT_MARGIN',
    'INSUFFICIENT_DEPTH',
    'MARK_UNAVAILABLE',
    'STALE_SNAPSHOT',
    'PROTECTION_CONFLICT',
    'PROTECTION_EXPOSURE',
    'timeout',
  ]) {
    api.preview = async () => {
      throw Error(reason);
    };
    session.edit(protectedDraft);
    await session.hold();
    assert.equal(session.state.error, reason);
    assert.equal(session.state.quote, undefined);
  }
  assert.ok(!calls.includes('build'));
  stop();
});
test('T27 T41 · delayed account reads, stale snapshots and errors do not restore old coverage', async () => {
  const { state, create, api } = harness();
  const r: Receipt = {
    signature: 'fixture',
    index: 0,
    protected: true,
    trader: other,
    symbol: 'BTC',
    lots: 100,
    requested: ['stopLoss'],
  };
  api.load = async () => r;
  state.confirmation = 'finalized';
  state.protection = {
    status: 'confirmed',
    trader: other,
    symbol: 'BTC',
    conditionalId: '55',
    attachment: 'detached',
    lots: 100,
    legs: [{ kind: 'stopLoss', status: 'confirmed', lots: 100 }],
  };
  let first = true;
  api.read = async (signature) => {
    assert.equal(signature, r.signature);
    const s = structuredClone(state);
    if (first) {
      first = false;
      await sleep(35);
    }
    return s;
  };
  const session = create();
  const stop = session.start(() => {});
  await sleep(2);
  state.slot++;
  state.protection = { status: 'absent' };
  await session.refresh();
  await sleep(45);
  assert.match(session.state.result!.join(' '), /absent/);
  state.slot--;
  await session.refresh();
  assert.match(session.state.error!, /Stale account/);
  assert.match(session.state.result!.join(' '), /unknown/);
  api.read = async () => {
    throw Error('Offline');
  };
  await session.refresh();
  assert.match(session.state.result!.join(' '), /unknown/);
  stop();
});

test('T11 - fresh backing covers the tier and fee reserve, including resting lots', () => {
  const s = snapshot();
  const a = s.accounts[0];
  a.availableMarginUsd = 50.22;
  assert.throws(() => review(response(S), S, market, s), /fee reserve/);
  a.availableMarginUsd = 50.23;
  review(response(S), S, market, s);
  a.orders = [{ symbol: 'BTC', orders: [{ sizeRemainingLots: '50' }] }];
  const limits = {
    ...market.limits,
    leverageTiers: [
      { maxLeverage: 10, maxSizeBaseLots: 100 },
      { maxLeverage: 4, maxSizeBaseLots: 200 },
    ],
  };
  assert.throws(() => review(response(S), S, { ...market, limits }, s), /fee reserve/);
  a.availableMarginUsd = 72;
  review(response(S), S, { ...market, limits }, s);
});
test('T28 · final rechecks slot, reservation and cross exposure before wallet and after signing', async () => {
  for (const variant of [
    'stale',
    'position',
    'reservation',
    'during',
    'funds',
    'duringFunds',
    'duringSave',
  ]) {
    const { state, api, calls } = harness();
    let head = 810;
    if (variant === 'duringSave') {
      const save = api.save;
      api.save = async (r) => {
        const undo = await save(r);
        head = 855;
        return undo;
      };
    }
    const build = api.build;
    api.build = async (i) => {
      const b = await build(i);
      b.preview.projectedGrossLeverage = 7;
      return b;
    };
    const session = new Session(
      market,
      authority,
      api,
      {
        ...rpc,
        getSlot: async () => head,
        sendRawTransaction: async () => {
          calls.push('send');
          throw Error();
        },
      },
      async (tx) => {
        calls.push('wallet');
        tx.signatures[0].fill(3);
        if (variant === 'duringFunds') state.accounts[0].availableMarginUsd = 0.01;
        else if (variant !== 'duringSave') head = 855;
        return tx;
      },
    );
    const stop = session.start(() => {});
    await sleep(2);
    state.accounts[0].positions = [{ symbol: 'BTC', basePositionLots: '-100' }];
    session.edit(
      ['position', 'funds', 'duringFunds'].includes(variant)
        ? { ...draft, orderType: 'market', marginMode: 'cross', cross: '100' }
        : protectedDraft,
    );
    await sleep(370);
    await session.hold();
    assert.ok(session.state.final?.changed);
    if (variant === 'stale') {
      head = 855;
      state.slot = 855;
      state.head = 855;
    }
    if (variant === 'funds') state.accounts[0].availableMarginUsd = 0.01;
    if (variant === 'position') state.accounts[0].positions = [];
    if (variant === 'reservation') state.pending = null;
    await session.hold();
    assert.equal(calls.includes('wallet'), variant.startsWith('during'));
    assert.equal(await api.load(), null);
    if (variant === 'during' || variant === 'duringSave')
      assert.deepEqual(session.state.draft, protectedDraft);
    if (variant.endsWith('unds')) assert.match(session.state.notice!, /Insufficient cross/);
    assert.ok(!calls.includes('send'));
    stop();
  }
});
test('T41 · failed or regressing account on edit hides previous protection and available funds', async () => {
  for (const stale of ['slot', 'read', 'preview']) {
    const { api, state, create } = harness();
    api.load = async () => ({
      signature: 'a',
      index: 0,
      symbol: 'BTC',
      lots: 100,
      protected: true,
      trader: other,
    });
    state.protection = {
      status: 'confirmed',
      trader: other,
      symbol: 'BTC',
      conditionalId: '55',
      attachment: 'detached',
      lots: 40,
      legs: [{ kind: 'stopLoss', status: 'confirmed', lots: 40 }],
    };
    const session = create(),
      stop = session.start(() => {});
    await sleep(5);
    assert.match(session.state.result!.join(' '), /detached.*40\/100.*SL confirmed/);
    assert.equal(session.state.available, 900);
    session.edit({ ...draft, marginMode: 'cross', cross: '' });
    assert.equal(session.state.available, 1250);
    if (stale === 'slot') state.slot--;
    else if (stale === 'preview')
      api.preview = async () => {
        throw Error('STALE_SNAPSHOT');
      };
    else
      api.read = async () => {
        throw Error('Offline');
      };
    session.edit(draft);
    await session.hold();
    assert.equal(session.state.available, undefined);
    assert.match(session.state.result!.join(' '), /unknown/);
    assert.equal(session.state.quote, undefined);
    stop();
  }
});
test('T37 · legacy protected receipt survives additional attempts and remains selectable per market and wallet', async () => {
  const { receipts } = await import('./receipts');
  const db = new Map<string, string>();
  const storage = {
    getItem: async (k: string) => db.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      db.set(k, v);
    },
  };
  const first = { signature: 'one', index: 0, symbol: 'BTC', lots: 100, protected: true, trader: other };
  db.set('phoenix:v2:' + authority + ':BTC', JSON.stringify(first));
  const local = receipts(storage, authority, 'BTC');
  const undo = await local.save({ ...first, signature: 'unsent' });
  await undo();
  assert.deepEqual(await local.history(), [first]);
  await local.save({ ...first, signature: 'two', protected: false });
  assert.deepEqual(
    (await local.history()).map((r) => r.signature),
    ['two', 'one'],
  );
  assert.equal(await receipts(storage, authority, 'SOL').load(), null);
  assert.equal(await receipts(storage, other, 'BTC').load(), null);
  const { api, create, state } = harness();
  Object.assign(api, local);
  const reads: (string | undefined)[] = [];
  api.read = async (sig) => {
    reads.push(sig);
    return state;
  };
  state.accounts[0].withdrawableUsdc = null;
  const session = create(),
    stop = session.start(() => {});
  await sleep(3);
  assert.equal(session.state.available, undefined);
  await session.refresh(undefined, 'one');
  assert.deepEqual(reads, ['two', 'one']);
  assert.equal(session.state.selected, 'one');
  session.edit({ ...draft, marginMode: 'cross', cross: '' });
  assert.equal(session.state.available, 1250);
  stop();
});
