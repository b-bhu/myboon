import assert from 'node:assert/strict';
import test from 'node:test';
import { act, type ReactTestInstance } from 'react-test-renderer';
import { renderSend, recipient } from './send-render.fixture';

function style(n: ReactTestInstance) {
  const s = typeof n.props.style === 'function' ? n.props.style({ pressed: false }) : n.props.style;
  return Object.assign({}, ...[s].flat(Infinity));
}

test('Send places all 12 keys outside the amount row, fitting one tray through the primary action', () => {
  for (const [w, h, pair, row, pad, primary] of [
    [390, 844, 356, 93, 185, 58],
    [360, 740, 326, 80, 159, 58],
    [320, 640, 298, 80, 145, 54],
    [430, 932, 396, 93, 202, 58],
  ]) {
    const s = renderSend(w, h);
    const tray = s.tree.root
      .findAllByType('MotionView' as never)
      .find((n) => style(n).paddingHorizontal != null)!;
    act(() => tray.parent!.props.onLayout({ nativeEvent: { layout: { width: w, height: h - 25 } } }));
    const input = () => s.tree.root.findAllByType('TextInput' as never)[0];
    act(() => input().props.onFocus());
    const keypad = s.find('Amount keypad');
    assert.equal(
      keypad.findAllByType('Pressable' as never).length,
      12,
      'dismiss belongs to tray, never a nested keypad row',
    );
    assert.equal(input().props.showSoftInputOnFocus, false);
    assert.equal(input().props.cursorColor, '#FFD166');
    assert.equal(input().props.placeholder, '0.00');
    assert.equal(w - 2 * style(tray).paddingHorizontal, pair);
    let p = keypad.parent!;
    while (p.type !== ('ScrollView' as never)) {
      assert.notEqual(style(p).flexDirection, 'row-reverse');
      assert.notEqual(style(p).flexDirection, 'row');
      assert.equal(style(p).paddingHorizontal, undefined);
      p = p.parent!;
    }
    const columns = keypad.findAllByType('View' as never).filter((n) => style(n).flexDirection === 'row');
    assert.equal(columns.length, 4);
    const padBox = style(keypad);
    let total = padBox.paddingBottom + 3 * padBox.gap;
    for (const [i, line] of columns.entries()) {
      const keys = line.findAllByType('Pressable' as never);
      const gap = style(line).gap;
      const col = (pair - 2 * gap) / 3;
      assert.ok(col > 90);
      assert.equal(keys.length, 3);
      for (const [j, k] of keys.entries()) {
        assert.equal(
          k.props.accessibilityLabel,
          ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Decimal point', '0', 'Delete previous digit'][
            3 * i + j
          ],
        );
        assert.equal(style(k).flex, 1);
        assert.ok(j * (col + gap) + col <= pair + 0.01);
      }
      total += style(keys[0]).minHeight;
    }
    assert.ok(Math.abs(total - pad) < 1, [total, pad].join(' vs '));
    const rows = s.tree.root.findAllByType('View' as never).filter((n) => style(n).minHeight === row);
    assert.equal(rows.length, 2);
    const press = s.find('Enter an amount');
    assert.equal(style(press).minHeight, primary);
    const track = s.find('Percentage of spendable balance').parent!;
    const facts = s.tree.root.findByProps({ testID: 'send-facts' });
    const beforeKeys =
      2 * row + style(track).height + style(track.parent!.parent!.parent!).marginTop + style(facts).minHeight;
    const occupied =
      style(s.find('Dismiss keypad')).minHeight +
      beforeKeys +
      total +
      primary +
      style(tray).paddingBottom +
      style(tray).borderTopWidth;
    assert.ok(occupied <= h - 25);
    assert.ok(beforeKeys + primary + 42 + 74 + 4 <= h - 25 - 132);
    s.press('1');
    assert.equal(input().props.value, '1');
    assert.match(s.text(), /Enter a recipient/);
    s.close();
  }
});

test('focus, precise typing and deletion preserve the same controls and trailing decimal', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = renderSend();
  const input = () => s.tree.root.findAllByType('TextInput' as never)[0];
  const to = s.find('Recipient Solana address');
  s.press('Enter an amount');
  s.press('1');
  s.press('Dismiss keypad');
  assert.equal(s.tree.root.findAllByProps({ accessibilityLabel: 'Amount keypad' }).length, 0);
  assert.equal(s.state.closes, 0);
  act(() => input().props.onFocus());
  s.back();
  assert.equal(s.state.closes, 0);
  act(() => input().props.onFocus());
  assert.equal(s.state.input.amountAtomic, '1000000');
  assert.equal(s.state.input.ready, false);
  assert.match(s.text(), /<1%/);
  assert.doesNotMatch(s.text(), /→/);
  act(() => t.mock.timers.tick(360));
  assert.match(s.text(), /125\.28 → 124\.28/);
  s.press('Decimal point');
  s.press('Decimal point');
  assert.equal(input().props.value, '1.');
  s.enter('1.123456');
  s.press('7');
  s.enter('2..5');
  s.enter('125.9999999');
  assert.equal(input().props.value, '1.123456');
  const del = s.find('Delete previous digit');
  act(() => del.props.onPressIn());
  act(() => t.mock.timers.tick(400));
  act(() => del.props.onTouchCancel());
  act(() => t.mock.timers.tick(400));
  assert.equal(input().props.value, '1.1234');
  act(() => to.props.onFocus());
  assert.equal(s.tree.root.findAllByProps({ accessibilityLabel: 'Amount keypad' }).length, 0);
  assert.equal(s.find('Recipient Solana address'), to);
  s.to(recipient);
  s.hideKeyboard();
  assert.equal(s.state.input.toAddress, recipient);
  assert.equal(s.state.input.amountAtomic, '1123400');
  assert.equal(s.state.closes, 0);
  s.close();
});

test('shortcut, cancelled drag, Max and exact balance retain the USDC draft independently of USD price', () => {
  const s = renderSend();
  s.state.token.balance = 10.000001;
  s.refresh();
  s.enter('2.500');
  s.to(recipient);
  const stretch = () => s.tree.root.find((n) => n.props.integrated === true);
  act(() => stretch().props.onStart());
  act(() => stretch().props.onChange(55));
  assert.equal(s.tree.root.findAllByType('TextInput' as never)[0].props.value, '5.5');
  assert.equal(s.state.input.amountAtomic, '2500000');
  assert.equal(s.state.input.ready, false);
  act(() => stretch().props.onCancel());
  assert.equal(s.tree.root.findAllByType('TextInput' as never)[0].props.value, '2.500');
  s.press('25%');
  assert.equal(s.state.input.amountAtomic, '2500000');
  s.press('50%');
  assert.equal(s.state.input.amountAtomic, '5000000');
  s.state.token.priceUsd = 0.95;
  s.refresh();
  assert.match(s.text(), /\$4\.75/);
  assert.equal(s.state.input.amountAtomic, '5000000');
  s.state.token.priceUsd = 0;
  s.refresh();
  assert.doesNotMatch(s.text(), /\$/);
  s.press('Max');
  assert.equal(s.state.input.amountAtomic, '10000001');
  assert.equal(s.state.input.ready, true);
  s.close();
});

test('zero, hidden, stale, retry, loading and signer failures cannot authorize or leak', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = renderSend();
  s.state.token.balance = 0;
  s.refresh();
  s.enter('1');
  assert.match(s.text(), /Insufficient USDC/);
  assert.equal(s.find('Max').props.disabled, true);
  assert.match(s.text(), /0 available/);
  assert.doesNotMatch(s.text(), /→/);
  s.state.token.balance = 125.28;
  s.state.hidden = true;
  s.refresh();
  act(() => t.mock.timers.tick(360));
  s.enter('234.28');
  const output = () =>
    s.text() +
    ' ' +
    s.tree.root
      .findAllByType('Pressable' as never)
      .map((n) => [n.props.accessibilityLabel, n.props.accessibilityHint].join(' '))
      .join(' ');
  assert.doesNotMatch(output(), /125\.28|109 USDC|124\.28|short|→/);
  assert.match(output(), /••••/);
  s.to(recipient);
  s.enter('1');
  s.state.hidden = false;
  s.state.error = 'unreachable';
  s.refresh();
  assert.equal(s.state.input.ready, false);
  assert.equal(s.find('Max').props.disabled, true);
  assert.match(s.text(), /Balance unavailable/);
  act(() =>
    s.tree.root
      .findAllByType('Pressable' as never)
      .find((n) => n.props.children?.props?.children === 'Balance unavailable · Retry')!
      .props.onPress(),
  );
  assert.equal(s.state.retries, 1);
  s.state.loading = true;
  s.state.error = null;
  s.refresh();
  assert.match(s.text(), /Loading balance/);
  assert.equal(s.state.input.ready, false);
  s.state.loading = false;
  s.state.summary.solana = 'other-wallet';
  s.refresh();
  assert.equal(s.state.input.ready, false);
  assert.equal(s.find('Max').props.disabled, true);
  s.state.summary.solana = 'sender';
  s.state.summary.apps.spot.status = 'unavailable';
  s.refresh();
  assert.equal(s.state.input.ready, false);
  s.state.summary.apps.spot.status = 'ok';
  s.state.canSign = false;
  s.refresh();
  assert.match(s.text(), /Signing unavailable/);
  s.state.canSign = true;
  s.refresh();
  assert.match(s.text(), /Hold to send/);
  assert.equal(s.state.input.amountAtomic, '1000000');
  s.close();
});

test('real hold cancels on interruption or intent change, then submits once on deliberate completion', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = renderSend();
  s.enter('1');
  s.to(recipient);
  const start = () => act(() => s.find('Hold to send').props.onPressIn());
  const finish = () => act(() => t.mock.timers.tick(1400));
  start();
  act(() => s.find('Hold to send').props.onPressOut());
  finish();
  start();
  s.enter('1.1234567');
  finish();
  assert.match(s.text(), /Invalid amount/);
  s.enter('1');
  start();
  s.to('invalid');
  finish();
  s.to(recipient);
  start();
  s.state.token.balance = 120;
  s.refresh();
  finish();
  start();
  s.state.loading = true;
  s.refresh();
  s.state.loading = false;
  s.refresh();
  finish();
  start();
  s.press('50%');
  finish();
  start();
  s.enter('1.');
  finish();
  assert.equal(s.state.sent.length, 0);
  start();
  finish();
  finish();
  assert.equal(s.state.sent.length, 1);
  assert.equal(s.state.sent[0].amountAtomic, '1000000');
  assert.equal(s.state.sent[0].toAddress, recipient);
  s.state.stage = 'pending';
  s.refresh();
  assert.equal(s.state.busy, true);
  s.state.stage = 'idle';
  s.refresh();
  assert.equal(s.state.busy, false);
  s.find('Hold to send');
  s.close();
});

test('retry and accessible confirmation share one target, costs have no fake fee, ETA or no-loss claims', () => {
  const s = renderSend();
  s.enter('2.5');
  s.to(recipient);
  assert.match(s.text(), /Network fee unavailable/);
  assert.doesNotMatch(s.text(), /rent|~|arrives|Swipe/);
  s.state.rent = 2039280;
  s.state.stage = 'failed';
  s.refresh();
  assert.match(s.text(), /0.00203928 SOL/);
  assert.doesNotMatch(s.text(), /safe|Slide/);
  const activate = (name: string) =>
    act(() => s.find(name).props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
  activate('Hold to retry send');
  assert.equal(s.state.sent.length, 0);
  s.enter('3');
  activate('Hold to send');
  assert.equal(s.state.sent.length, 0);
  activate('Confirm send');
  assert.equal(s.state.sent.length, 1);
  assert.equal(s.state.sent[0].amountAtomic, '3000000');
  s.close();
});

test('a long valid draft survives overflow, account replacement clears fields and focus', () => {
  const s = renderSend(320, 640);
  s.press('Enter an amount');
  s.enter('1234567890.123456');
  s.to(recipient);
  assert.equal(s.state.input.amountAtomic, '1234567890123456');
  assert.match(s.text(), /Insufficient USDC/);
  s.enter('18446744073709.551616');
  assert.equal(s.state.input.amountAtomic, '1234567890123456');
  assert.equal(s.state.input.ready, false);
  assert.match(s.text(), /Invalid amount/);
  s.state.owner = 'new-owner';
  s.refresh();
  assert.equal(s.state.input.amountAtomic, null);
  assert.equal(s.state.input.toAddress, null);
  assert.equal(s.tree.root.findAllByProps({ accessibilityLabel: 'Amount keypad' }).length, 0);
  s.close();
});

test('drag previews never rewrite a receipt or redirect saved-send recovery', () => {
  const s = renderSend();
  s.enter('1');
  s.to(recipient);
  const stretch = () => s.tree.root.find((n) => n.props.integrated === true);
  const draft = () => s.tree.root.findAllByType('TextInput' as never)[0].props.value;
  const preview = () => {
    act(() => stretch().props.onStart());
    act(() => stretch().props.onChange(75));
    assert.equal(draft(), '93.96');
    assert.doesNotMatch(s.text(), /Sent|Confirmed/);
    assert.equal(s.state.input.amountAtomic, '1000000');
    assert.equal(s.state.input.ready, false);
  };
  s.state.stage = 'done';
  s.refresh();
  preview();
  act(() => stretch().props.onCancel());
  assert.equal(draft(), '1');
  assert.match(s.text(), /Sent · 1 USDC/);
  preview();
  act(() => stretch().props.onEnd(75));
  assert.equal(s.state.input.amountAtomic, '93960000');
  assert.doesNotMatch(s.text(), /Sent|Confirmed/);
  s.enter('1');
  preview();
  const staleEnd = stretch().props.onEnd;
  s.state.stage = 'checking';
  s.refresh();
  act(() => staleEnd(75));
  assert.equal(draft(), '1');
  s.press('Tap to check again');
  assert.equal(s.state.checked, '1000000');
  assert.equal(s.state.sent.length, 0);
  s.close();
});

test('hidden sizing adjusts from the explicit shortcut and conceals balance-derived values', () => {
  const s = renderSend();
  s.state.hidden = true;
  s.refresh();
  const slider = () => s.find('Percentage of spendable balance');
  const step = (actionName: string) =>
    act(() => slider().props.onAccessibilityAction({ nativeEvent: { actionName } }));
  s.press('50%');
  assert.equal(s.state.input.amountAtomic, '62640000');
  step('increment');
  assert.equal(s.state.input.amountAtomic, '63892800');
  step('increment');
  assert.equal(s.state.input.amountAtomic, '65145600');
  step('decrement');
  assert.equal(s.state.input.amountAtomic, '63892800');
  assert.doesNotMatch(s.text(), /125\.28|→|short/);
  s.enter('62.64');
  assert.equal(slider().props.accessibilityValue.now, undefined);
  assert.equal(slider().props.accessibilityValue.text, 'Percentage hidden');
  assert.doesNotMatch(s.text(), /50%/);
  s.close();
});

test('changing privacy cancels the preview and retires callbacks even if the original mask returns', () => {
  for (const hidden of [false, true]) {
    const s = renderSend();
    s.state.hidden = hidden;
    s.refresh();
    s.enter('1.0');
    s.to(recipient);
    const slider = () => s.tree.root.find((n) => n.props.integrated === true).props;
    const draft = () => s.tree.root.findAllByType('TextInput' as never)[0].props.value;
    const old = slider();
    act(() => old.onStart());
    act(() => old.onChange(75));
    assert.equal(draft(), '93.96');
    s.state.hidden = !hidden;
    s.refresh();
    assert.equal(draft(), '1.0');
    assert.doesNotMatch(s.text(), /Adjusting amount/);
    assert.equal(s.state.input.ready, true);
    s.enter('2.5');
    act(() => old.onEnd(75));
    assert.equal(draft(), '2.5');
    assert.equal(s.state.input.amountAtomic, '2500000');

    s.state.hidden = hidden;
    s.refresh();
    act(() => slider().onStart());
    act(() => slider().onChange(50));
    act(() => {
      old.onStart();
      old.onChange(75);
      old.onEnd(75);
      old.onCancel();
    });
    assert.equal(draft(), '62.64');
    assert.equal(s.state.input.amountAtomic, '2500000');
    act(() => slider().onEnd(50));
    assert.equal(s.state.input.amountAtomic, '62640000');
    assert.equal(s.state.sent.length, 0);
    s.close();
  }
});

test('Send waits for the recipient keyboard to hide before displaying the amount pad', () => {
  const s = renderSend();
  const pad = () => s.tree.root.findAllByProps({ accessibilityLabel: 'Amount keypad' });
  const recipient = s.find('Recipient Solana address');
  act(() => {
    recipient.props.onFocus();
    s.ime.show(true);
  });
  s.to('invalid');
  assert.deepEqual(s.ime.dismissals, []);
  s.press('Edit Amount to send in USDC');
  assert.equal(pad().length, 0);
  assert.deepEqual(s.ime.dismissals, [true]);
  act(() => s.ime.show(false));
  assert.equal(pad().length, 1);
  s.press('1');
  assert.equal(s.find('Recipient Solana address').props.value, 'invalid');
  assert.equal(s.state.input.amountAtomic, '1000000');
  s.press('Dismiss keypad');
  assert.equal(pad().length, 0);
  assert.equal(s.state.closes, 0);
  s.close();
});
