import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react-test-renderer';
import { renderSend, recipient } from './send-render.fixture';

const paste = 'Paste address from clipboard';
const field = 'Recipient Solana address';

test('empty, rejected and invalid reads are recoverable without a send', async () => {
  const s = renderSend();
  s.enter('1');
  for (const [read, message] of [
    [async () => '   ', /Clipboard is empty/],
    [
      async () => {
        throw Error('denied');
      },
      /Clipboard unavailable/,
    ],
    [async () => 'invalid', /not a Solana address/],
  ] as const) {
    s.state.read = read;
    await act(async () => s.find(paste).props.onPress());
    assert.match(s.text(), message);
    assert.equal(s.state.input.ready, false);
    assert.equal(s.find(field).props.value, message.source.includes('Solana') ? 'invalid' : '');
  }
  s.state.read = async () => ' ' + recipient + ' ';
  await act(async () => s.find(paste).props.onPress());
  assert.equal(s.state.input.toAddress, recipient);
  assert.equal(s.state.input.ready, true);
  assert.equal(s.state.sent.length, 0);
  s.close();
});

test('manual input, superseding paste, lock, close and account replacement retire a clipboard read', async () => {
  for (const change of ['typing', 'second paste', 'locked', 'closed', 'owner']) {
    const s = renderSend();
    s.enter('2');
    s.to(recipient);
    let resolve!: (value: string) => void;
    s.state.read = () =>
      new Promise((done) => {
        resolve = done;
      });
    s.press(paste);
    assert.equal(s.state.input.ready, false);
    if (change === 'typing') s.to(' ' + recipient + ' ');
    if (change === 'second paste') {
      s.state.read = async () => recipient;
      await act(async () => s.find(paste).props.onPress());
    }
    if (change === 'locked') {
      s.state.stage = 'pending';
      s.refresh();
      assert.equal(s.find(paste).props.disabled, true);
      s.state.stage = 'idle';
      s.refresh();
    }
    if (change === 'owner') {
      s.state.owner = 'owner-b';
      s.refresh();
    }
    if (change === 'closed') s.close();
    const resets = s.state.resets;
    await act(async () => {
      resolve('invalid');
    });
    assert.equal(s.state.resets, resets);
    assert.equal(s.state.sent.length, 0);
    if (change !== 'closed') {
      assert.equal(s.find(field).props.value, change === 'owner' ? '' : recipient);
      s.close();
    }
  }
});

test('checking permits only status checks, confirmation reconciles the debit without double charging recovery', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const recovered of [false, true]) {
    const s = renderSend();
    s.enter('1');
    s.to(recipient);
    const confirmed = s.state.input.onConfirmed!;
    s.state.stage = 'checking';
    s.refresh();
    assert.equal(s.state.busy, true);
    assert.equal(s.find(field).props.editable, false);
    assert.equal(s.find('Max').props.disabled, true);
    assert.equal(s.find(paste).props.disabled, true);
    s.press('Tap to check again');
    assert.equal(s.state.checks, 1);
    assert.equal(s.state.sent.length, 0);
    act(() => confirmed(recovered));
    s.state.stage = 'done';
    s.refresh();
    assert.match(s.text(), /Sent · 1 USDC/);
    if (recovered) assert.doesNotMatch(s.text(), /Confirmed in/);
    assert.equal(s.state.retries, 1);
    assert.match(s.text(), recovered ? /125\.28 available/ : /124\.28 last known/);
    if (!recovered) {
      s.state.summary = structuredClone(s.state.summary);
      s.refresh();
      assert.match(s.text(), /124\.28 last known/);
      assert.equal(s.state.input.ready, false);
      assert.equal(s.find('Max').props.disabled, true);
    }
    s.state.summary = structuredClone(s.state.summary);
    s.state.summary.apps.spot.summary!.tokens[0].balance = 123;
    s.refresh();
    assert.match(s.text(), /123 available/);
    assert.match(s.text(), /Sent · 1 USDC/);
    act(() => t.mock.timers.tick(16000));
    assert.equal(s.state.retries, 2);
    s.close();
  }
});
