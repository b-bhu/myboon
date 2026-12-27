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
import { SendTransactionError } from '@solana/web3.js';
import {
  PreflightRejected,
  signAndDispatch,
  finalizedUpdates,
  authorize,
  decode,
  readback,
  type Receipt,
} from './execution';
import { Session, remainingCloseLots, type Client } from './session';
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
        word + ' if filled (' + prior * sign + ' → ' + after * sign + ' signed lots)',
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
      calls.push('preview');
      return response(i);
    },
    build: async (i) => {
      requests.push(i);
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
test('opening and editing never preview; a completed Short hold builds and submits once', async () => {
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
    assert.deepEqual(calls, ['account', 'build', 'wallet', 'send', 'signature']);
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
for (const estimate of ['changed', 'unavailable', 'late', 'partial', 'full', 'failed'])
  test('one hold closes reduce-only with estimate ' + estimate, async () => {
    const { api, calls, state } = harness();
    state.accounts[0].positions = [{ symbol: 'BTC', basePositionLots: '100', positionSequenceNumber: '5' }];
    const close = { lots: 100, sequence: '5', positionLots: '100' };
    const make = (i: Intent) => {
      assert.equal(i.reduceOnly, true);
      assert.deepEqual(i.close, close);
      const result = response({ ...i, notionalUsd: '500' });
      Object.assign(result.preview, { close, reduceOnly: true, projectedFreeMarginUsd: null });
      return result;
    };
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    api.preview = async (i) => {
      if (estimate === 'unavailable') throw Error('Preview offline');
      if (estimate === 'late') await delayed;
      return make(i);
    };
    api.build = async (i) => {
      calls.push('build');
      const result = make(i);
      result.preview.projectedGrossLeverage = 0;
      return result;
    };
    const session = new Session(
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
      true,
    );
    const stop = session.start(() => {});
    try {
      await sleep(0);
      session.edit({
        ...draft,
        side: 'short',
        orderType: 'market',
        marginMode: 'cross',
        closing: { ...close, percent: 100, subaccountIndex: 0 },
      });
      await sleep(350);
      assert.equal(session.state.stage, 'ready');
      assert.equal(!!session.state.quote, !['unavailable', 'late'].includes(estimate));
      if (['partial', 'full', 'failed'].includes(estimate)) {
        state.confirmation = estimate === 'failed' ? 'failed' : 'finalized';
        if (estimate === 'full') state.accounts[0].positions = [];
        if (estimate === 'partial') state.accounts[0].positions[0].basePositionLots = '25';
      } else state.confirmation = null;
      const held = session.hold();
      release();
      await held;
      assert.equal(
        session.state.outcome,
        estimate === 'failed'
          ? 'failed'
          : estimate === 'full' || estimate === 'partial'
            ? 'placed'
            : 'confirming',
      );
      assert.deepEqual(
        session.state.closeSnapshot,
        ['full', 'partial'].includes(estimate) ? state : undefined,
      );
      assert.equal(session.state.remainingLots, estimate === 'full' ? 0 : estimate === 'partial' ? 25 : 100);
      assert.equal(session.state.quote, undefined);
      assert.deepEqual(
        calls,
        ['account', 'build', 'wallet', 'send', 'signature'],
        session.state.notice ?? session.state.error,
      );
    } finally {
      stop();
    }
  });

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
test('T21–T37 · one build, immutable exits, cancellation, and pending recovery', async () => {
  for (const variant of [
    'unsupported',
    'interrupted',
    'unchanged',
    'changed',
    'closed',
    'simulation',
    'mismatch',
  ]) {
    const { state, api, calls, requests, create } = harness();
    const session = create();
    const stop = session.start(() => {});
    await sleep(0);
    const build = api.build;
    api.build = async (i) => {
      if (variant === 'unsupported') throw Error('ATTACHED_EXITS_UNSUPPORTED');
      if (variant === 'simulation') throw Error('SIMULATION_FAILED_REFRESH');
      const r = await build(i);
      if (variant === 'changed') r.preview.projectedGrossLeverage = 6;
      if (variant === 'mismatch') r.preview.protection = 'none';
      return r;
    };
    session.edit(protectedDraft);
    const first = session.hold();
    if (variant === 'interrupted') session.interrupt();
    if (variant === 'closed') stop();
    await session.hold();
    await first;
    assert.ok(!calls.includes('preview'));
    if (variant === 'unsupported' || variant === 'simulation') {
      assert.match(session.state.notice!, /UNSUPPORTED|SIMULATION/);
      assert.equal(session.state.draft.takeProfit.value, '4');
    } else assert.deepEqual(requests, [P]);
    if (variant === 'unchanged' || variant === 'changed') {
      assert.deepEqual(calls, ['account', 'build', 'wallet', 'send', 'signature']);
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
      assert.ok(!calls.includes('wallet'));
      assert.ok(!calls.includes('send'));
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
    api.build = async () => {
      throw Error(reason);
    };
    session.edit(protectedDraft);
    await session.hold();
    assert.equal(session.state.notice, reason);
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
test('T28 · a moving slot cannot expire a valid transaction, but blockhash expiry prevents dispatch', async () => {
  for (const expire of [false, true]) {
    const { api, calls } = harness();
    let height = 900;
    const session = new Session(
      market,
      authority,
      api,
      {
        ...rpc,
        getBlockHeight: async () => height,
        getSlot: async () => 99999,
        sendRawTransaction: async () => {
          calls.push('send');
          throw Error('ambiguous');
        },
      },
      async (tx) => {
        calls.push('wallet');
        tx.signatures[0].fill(4);
        if (expire) height = 1001;
        return tx;
      },
    );
    const stop = session.start(() => {});
    await sleep(0);
    session.edit(protectedDraft);
    await session.hold();
    assert.equal(calls.includes('send'), !expire);
    if (expire) assert.equal(await api.load(), null);
    else assert.deepEqual(calls, ['account', 'build', 'wallet', 'send', 'signature']);
    stop();
  }
});
test('T41 · failed or regressing account on edit hides previous protection and available funds', async () => {
  for (const stale of ['slot', 'read', 'build']) {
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
    api.build = async () => {
      throw Error('STALE_SNAPSHOT');
    };
    if (stale === 'slot') state.slot--;
    else if (stale === 'build') state.pending = { kind: 'order', expiry: 1000 };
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
test('Close result requires the exact account and position and reports remaining size', () => {
  const state = snapshot(),
    receipt = { signature: 'sig', symbol: 'BTC', lots: 8, index: 0, protected: false };
  const close = { sequence: '5', lots: 8, positionLots: '8', subaccountIndex: 0, percent: 100 };
  for (const [size, expected] of [
    ['8', 8],
    ['3', 3],
    ['0', 0],
    ['-2', undefined],
    ['9', undefined],
  ] as const) {
    state.accounts[0].positions = [{ symbol: 'BTC', basePositionLots: size, positionSequenceNumber: '5' }];
    assert.equal(remainingCloseLots(state, receipt, close), expected);
  }
  state.accounts[0].positions = [{ symbol: 'BTC', basePositionLots: '3', positionSequenceNumber: '6' }];
  assert.equal(remainingCloseLots(state, receipt, close), undefined);
  state.accounts[0].positions = [];
  assert.equal(remainingCloseLots(state, receipt, close), 0);
  assert.equal(remainingCloseLots(state, { ...receipt, index: 1 }, close), undefined);
});
test('Solana retry defaults, explicit rejection rollback and uncertain receipt recovery', async () => {
  const built = response(P);
  for (const mode of ['accepted', 'preflight', 'timeout']) {
    const events: string[] = [];
    const signature = bs58.encode(new Uint8Array(64).fill(3));
    const reason =
      mode === 'preflight'
        ? new SendTransactionError({
            action: 'simulate',
            signature: '',
            transactionMessage: 'Transaction simulation failed: Blockhash not found',
          })
        : new Error('timeout');
    const send = signAndDispatch(
      built,
      authority,
      {
        ...rpc,
        sendRawTransaction: async (_, opts) => {
          events.push('send');
          assert.deepEqual(opts, { preflightCommitment: 'confirmed' });
          if (mode !== 'accepted') throw reason;
          return signature;
        },
      },
      async (tx) => {
        tx.signatures[0].fill(3);
        return tx;
      },
      () => true,
      async () => {
        events.push('persist');
        return async () => {
          events.push('rollback');
        };
      },
      (sig) => {
        assert.equal(sig, signature);
        events.push('track');
      },
    );
    if (mode === 'accepted') await send;
    else
      await assert.rejects(
        send,
        (e) =>
          e instanceof Error &&
          e.cause === reason &&
          e instanceof PreflightRejected === (mode === 'preflight'),
      );
    assert.deepEqual(events, ['persist', 'send', mode === 'preflight' ? 'rollback' : 'track']);
  }
});
test('Read signature after blockhash expiry before deciding whether it landed', async () => {
  for (const confirmation of [null, 'finalized', 'failed']) {
    const events: string[] = [];
    for await (const s of finalizedUpdates(
      {
        ...rpc,
        getBlockHeight: async () => {
          events.push('height');
          return 1001;
        },
      },
      1000,
      async () => {
        events.push('status');
        return { ...snapshot(), confirmation };
      },
      () => true,
    )) {
      events.push(String(s.confirmation));
      break;
    }
    assert.deepEqual(events, confirmation ? ['height', 'status', confirmation] : ['height', 'status']);
  }
});
import {
  effectObserved,
  profileReceipts,
  reconcileProfileAction,
  submitProfileAction,
} from '../profile/profileActions';
import { protectedFixture, precision } from '../profile/fixtures';
import { rows, type Listing } from '../profile/model';

function localStorageForProfile() {
  const data = new Map<string, string>();
  return {
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: async (key: string) => {
      data.delete(key);
    },
  };
}

test('profile actions persist before broadcast, recover after interruption and never replay a send', async () => {
  const storage = localStorageForProfile();
  const store = profileReceipts(storage, authority);
  const target = { kind: 'cancel' as const, symbol: 'BTC', subaccountIndex: 0, orderSequenceNumber: '9' };
  const signature = bs58.encode(new Uint8Array(64).fill(3));
  let sent = 0;
  let active = true;
  const ctx = {
    owner: authority,
    store,
    markets: () => new Map(),
    active: () => active,
    rpc: {
      ...rpc,
      sendRawTransaction: async () => {
        sent++;
        assert.equal((await store.load())?.signature, signature);
        active = false;
        throw Error('RPC response lost');
      },
    },
    read: async (sig: string) => {
      assert.equal(sig, signature);
      return { ...snapshot(), confirmation: 'finalized' };
    },
  };
  const submit = () =>
    submitProfileAction(
      ctx,
      target,
      async () => response(P),
      async (tx) => {
        tx.signatures[0].fill(3);
        return tx;
      },
      () => {},
    );
  assert.match(await submit(), /not confirmed/);
  const restarted = profileReceipts(storage, authority);
  assert.equal(await profileReceipts(storage, other).load(), null);
  const saved = (await restarted.load())!;
  assert.equal(saved.kind, 'cancel');
  active = true;
  await assert.rejects(submit(), /last Phoenix request/);
  assert.equal(sent, 1);
  await restarted.clear('unrelated');
  assert.ok(await restarted.load());
  assert.match(await reconcileProfileAction({ ...ctx, store: restarted }, saved), /no longer open/);
  assert.equal(await store.load(), null);
  assert.equal(sent, 1);
});

test('TP/SL and cancellation verify their own account, order and trigger effects', () => {
  const markets = new Map(['X', 'Y'].map((s) => [s, { precision } as Listing]));
  const account = protectedFixture(authority);
  for (const child of account.accounts!) {
    for (const group of [...child.positions, ...child.triggers]) {
      group.conditionalTakeProfitTriggers[0].trigger.percent = 100;
      group.conditionalStopLossTriggers[0].trigger.percent = 100;
    }
  }
  const x = rows(account.accounts!, markets).positions.find((p) => p.symbol === 'X')!;
  const target = { owner: authority, signature: 'test', expiry: 10, subaccountIndex: 0, symbol: 'X' };
  const cancel = { ...target, kind: 'cancel' as const, orderSequenceNumber: '1' };
  assert.equal(effectObserved(cancel, account, markets), false);
  assert.equal(effectObserved({ ...cancel, orderSequenceNumber: '9' }, account, markets), true);
  const edit = {
    ...target,
    kind: 'exits' as const,
    tick: x.tick!.toString(),
    positionLots: x.positionLots,
    sequence: x.sequence,
    after: { tp: '120', sl: '90' },
  };
  assert.equal(effectObserved(edit, account, markets), true);
  assert.equal(effectObserved({ ...edit, after: { tp: '119', sl: '90' } }, account, markets), false);
  assert.equal(effectObserved({ ...edit, sequence: '99' }, account, markets), false);
  assert.equal(effectObserved({ ...edit, positionLots: '1' }, account, markets), false);
  assert.equal(effectObserved({ ...edit, subaccountIndex: 2 }, account, markets), false);
  account.accounts![1].positions[0].conditionalTakeProfitTriggers[0].trigger.percent = 50;
  assert.equal(effectObserved(edit, account, markets), false);
});

test('profile actions release preflight errors, declined signatures and expired receipts', async () => {
  const storage = localStorageForProfile();
  const store = profileReceipts(storage, authority);
  const target = {
    kind: 'exits' as const,
    symbol: 'BTC',
    subaccountIndex: 0,
    tick: '1',
    positionLots: '1',
    sequence: '1',
    after: { tp: '1', sl: null },
  };
  const ctx = {
    owner: authority,
    store,
    rpc: {
      ...rpc,
      sendRawTransaction: async () => {
        throw new SendTransactionError({
          action: 'simulate',
          signature: '',
          transactionMessage: 'Transaction simulation failed',
        });
      },
    },
    markets: () => new Map(),
    active: () => true,
    read: async () => snapshot(),
  };
  for (const decline of [true, false]) {
    await assert.rejects(
      submitProfileAction(
        ctx,
        target,
        async () => response(P),
        async (tx) => {
          if (decline) throw Error('declined');
          tx.signatures[0].fill(3);
          return tx;
        },
        () => {},
      ),
      decline ? /Wallet declined/ : PreflightRejected,
    );
    assert.equal(await store.load(), null);
  }
  const receipt = {
    ...target,
    owner: authority,
    signature: bs58.encode(new Uint8Array(64).fill(3)),
    expiry: 899,
  };
  await store.save(receipt);
  assert.match(await reconcileProfileAction(ctx, receipt), /expired/);
  assert.equal(await store.load(), null);
});
