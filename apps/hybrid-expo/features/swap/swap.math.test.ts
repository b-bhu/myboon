import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatAtomicAmount,
  parseSlippagePercentToBps,
  parseUiAmountToAtomic,
  percentageOfAtomic,
  sanitizeAmountInput,
} from './swap.math';

test('parses decimal UI amounts without floating point', () => {
  assert.equal(parseUiAmountToAtomic('10', 6), '10000000');
  assert.equal(parseUiAmountToAtomic('0.000001', 6), '1');
  assert.throws(() => parseUiAmountToAtomic('1e3', 6));
  assert.throws(() => parseUiAmountToAtomic('0.0000001', 6));
});

test('formats atomic amounts and preserves exact sell presets', () => {
  assert.equal(formatAtomicAmount('76420000', 6), '76.42');
  assert.equal(percentageOfAtomic('76420000', 25), '19105000');
  assert.equal(percentageOfAtomic('76420000', 50), '38210000');
  assert.equal(percentageOfAtomic('76420000', 75), '57315000');
  assert.equal(percentageOfAtomic('76420000', 100), '76420000');
});

test('converts bounded custom slippage to basis points exactly', () => {
  assert.equal(parseSlippagePercentToBps('0.5'), 50);
  assert.equal(parseSlippagePercentToBps('15.25'), 1525);
  assert.equal(parseSlippagePercentToBps('50'), 5000);
  assert.throws(() => parseSlippagePercentToBps('50.01'));
});

// Issue #1006: one sanitizer for every Pay amount keystroke or paste.
test('sanitizes amount text to digits and one point, cut to token decimals', () => {
  assert.equal(sanitizeAmountInput('1,5', 9), '1.5');
  assert.equal(sanitizeAmountInput('1.2.3', 9), '1.2');
  assert.equal(sanitizeAmountInput('1.2.', 9), '1.2');
  assert.equal(sanitizeAmountInput('1..5', 9), '1.');
  assert.equal(sanitizeAmountInput('1.2.3', 0), '1');
  assert.equal(sanitizeAmountInput('0.1234567', 6), '0.123456');
  assert.equal(sanitizeAmountInput('1,5', 0), '1');
  assert.equal(sanitizeAmountInput('.5', 6), '0.5');
  assert.equal(sanitizeAmountInput('.', 6), '0.');
  assert.equal(sanitizeAmountInput('1.', 6), '1.');
  assert.equal(sanitizeAmountInput('', 6), '');
  assert.equal(sanitizeAmountInput('12a', 6), '12');
});

test('strips leading zeros but keeps a lone zero before a point', () => {
  assert.equal(sanitizeAmountInput('00012', 9), '12');
  assert.equal(sanitizeAmountInput('00', 9), '0');
  assert.equal(sanitizeAmountInput('0', 9), '0');
  assert.equal(sanitizeAmountInput('0.5', 9), '0.5');
  assert.equal(sanitizeAmountInput('000.5', 9), '0.5');
  assert.equal(sanitizeAmountInput('0012.50', 9), '12.50');
});
