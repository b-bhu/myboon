import assert from 'node:assert/strict';
import test from 'node:test';
import { installThrowIfAborted } from './abort-signal';

test('React Native signals can be polled until cancellation without replacing the signal', () => {
  class Signal {
    declare throwIfAborted: () => void;
    aborted = false;
  }
  const signal = new Signal();
  installThrowIfAborted(Signal.prototype);
  signal.throwIfAborted();
  signal.aborted = true;
  assert.throws(() => signal.throwIfAborted(), { name: 'AbortError' });
  const reason = new Error('Socket closed');
  Object.assign(signal, { reason });
  assert.throws(() => signal.throwIfAborted(), (error) => error === reason);
});

test('leave native throwIfAborted intact when present', () => {
  const native = AbortSignal.prototype.throwIfAborted;
  const prototype = Object.freeze({ throwIfAborted: native });
  installThrowIfAborted(prototype);
  assert.equal(prototype.throwIfAborted, native);
});
