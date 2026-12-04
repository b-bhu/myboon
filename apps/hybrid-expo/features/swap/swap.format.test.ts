import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTokenAtomic, formatTokenNumber, formatUsd } from './swap.format';

test('1 or more: up to 4 decimals, trailing zeros trimmed', () => {
  assert.equal(formatTokenAtomic('43862500', 6), '43.8625');
  assert.equal(formatTokenAtomic('43862599', 6), '43.8625');
  assert.equal(formatTokenAtomic('66470000', 6), '66.47');
  assert.equal(formatTokenAtomic('2000000000', 9), '2');
  assert.equal(formatTokenAtomic('1000000', 6), '1');
  assert.equal(formatTokenAtomic('123456789', 0), '123456789');
});

test('below 1: 4 significant digits', () => {
  assert.equal(formatTokenAtomic('4518249', 9), '0.004518');
  assert.equal(formatTokenAtomic('15083333', 9), '0.01508');
  assert.equal(formatTokenAtomic('999999', 6), '0.9999');
  assert.equal(formatTokenAtomic('100000', 6), '0.1');
  assert.equal(formatTokenAtomic('1', 9), '0.000000001');
  assert.equal(formatTokenAtomic('0', 9), '0');
});

test('exact for big atomic values, and a dash for no value', () => {
  assert.equal(formatTokenAtomic('18446744073709551615', 9), '18446744073.7095');
  assert.equal(formatTokenAtomic(undefined, 9), '—');
  assert.equal(formatTokenAtomic('12.5', 9), '—');
});

test('numbers such as a rate follow the same rule', () => {
  assert.equal(formatTokenNumber(66.4733), '66.4733');
  assert.equal(formatTokenNumber(66.47), '66.47');
  assert.equal(formatTokenNumber(0.015083), '0.01508');
  assert.equal(formatTokenNumber(0.0000123456), '0.00001234');
  assert.equal(formatTokenNumber(1), '1');
  assert.equal(formatTokenNumber(Number.NaN), '—');
});

test('USD has 2 decimals and "< $0.01" below a cent', () => {
  assert.equal(formatUsd(0.3), '$0.30');
  assert.equal(formatUsd(1234.5), '$1,234.50');
  assert.equal(formatUsd(0.004), '< $0.01');
  assert.equal(formatUsd(0), '$0.00');
  assert.equal(formatUsd(null), '');
});
