import { decimal, units, trigger, percent, indicative, type Exit } from '../trade/draft';
import { canEditPosition, type Position } from './model';

export type ExitFields = { tp: string; sl: string };
export function existing(p: Position) {
  const price = (v: bigint | null) => (v === null ? '' : decimal(v));
  return {
    tp: price(p.long ? p.right.price : p.left.price),
    sl: price(p.long ? p.left.price : p.right.price),
  };
}
export function levels(fields: ExitFields) {
  return {
    tp: fields.tp ? decimal(units(fields.tp)) : null,
    sl: fields.sl ? decimal(units(fields.sl)) : null,
  };
}
export function matches(p: Position, other: Position | undefined, expected: ExitFields) {
  return !!other && other.key === p.key && sameTerms(p, other, expected);
}
function sameTerms(p: Position, other: Position, expected: ExitFields) {
  return (
    other.positionLots === p.positionLots &&
    other.tick === p.tick &&
    !other.left.ambiguous &&
    !other.right.ambiguous &&
    JSON.stringify(levels(existing(other))) === JSON.stringify(levels(expected))
  );
}
// A sequence change can also mean a close and reopen. Only offer a fresh
// review for one equivalent position. Never bind an existing hold to it.
export function reviewCandidate(previous: Position, positions: Position[]) {
  const candidates = positions.filter((p) => p.child === previous.child && p.symbol === previous.symbol);
  const next = candidates[0];
  if (
    candidates.length !== 1 ||
    next.sequence === previous.sequence ||
    next.long !== previous.long ||
    !next.entry ||
    next.entry !== previous.entry ||
    !canEditPosition(next)
  )
    return;
  return sameTerms(previous, next, existing(previous)) ? next : undefined;
}
export function validate(p: Position, fields: ExitFields, mark: number | null) {
  if (!p.tick || p.tick <= 0n) return 'Price precision unavailable.';
  const before = existing(p);
  for (const field of ['tp', 'sl'] as const) {
    if (!fields[field]) continue;
    const name = field === 'tp' ? 'Take profit' : 'Stop loss';
    const v = units(fields[field]);
    if (!v || v % p.tick !== 0n || v / p.tick > BigInt(Number.MAX_SAFE_INTEGER))
      return name + ' must be a positive multiple of $' + decimal(p.tick) + '.';
    if (mark === null) return 'Waiting for a current mark price.';
    const above = (field === 'tp') === p.long;
    if (above ? Number(fields[field]) <= mark : Number(fields[field]) >= mark)
      return name + ' must be ' + (above ? 'above' : 'below') + ' the mark price.';
  }
  if (JSON.stringify(levels(before)) === JSON.stringify(levels(fields)))
    return before.tp || before.sl ? 'Change a price or clear TP or SL.' : 'Enter a take profit or stop loss.';
  return '';
}
export function request(owner: string, p: Position, fields: ExitFields, rentLamports: string) {
  return {
    rentLamports,
    authority: owner,
    symbol: p.symbol,
    subaccountIndex: p.child,
    sequence: p.sequence,
    positionLots: p.positionLots,
    before: levels(existing(p)),
    after: levels(fields),
  };
}
export function verifyBuild(
  body: ReturnType<typeof request>,
  build: {
    account: { authority: string; traderPdaIndex: number; traderSubaccountIndex: number };
    exits: ReturnType<typeof request>;
  },
) {
  const { account, exits } = build;
  if (
    account?.authority !== body.authority ||
    account.traderPdaIndex !== 0 ||
    account.traderSubaccountIndex !== body.subaccountIndex ||
    !exits ||
    exits.rentLamports !== body.rentLamports ||
    exits.authority !== body.authority ||
    exits.symbol !== body.symbol ||
    exits.sequence !== body.sequence ||
    exits.positionLots !== body.positionLots ||
    exits.subaccountIndex !== body.subaccountIndex ||
    exits.before?.tp !== body.before.tp ||
    exits.before?.sl !== body.before.sl ||
    exits.after?.tp !== body.after.tp ||
    exits.after?.sl !== body.after.sl
  )
    throw Error('Your position or TP/SL changed. Reopen the position.');
}
export type ExitInput = Exit & { price: string; reference: string };
export function priceInput(value: string): ExitInput {
  return { unit: '$', value, price: value, reference: '' };
}
export function switchInput(input: ExitInput, mark: number | null, tick: bigint) {
  if (input.unit === '%') return priceInput(input.price);
  const reference = indicative(mark, tick);
  const pct = percent(input.price, reference);
  if (input.price && (!pct || !units(pct))) return input;
  // Toggling the display must not round or otherwise edit an existing trigger.
  return { unit: '%' as const, value: pct, price: input.price, reference };
}
export function typeInput(
  input: ExitInput,
  value: string,
  field: keyof ExitFields,
  long: boolean,
  mark: number | null,
  tick: bigint,
  replace: boolean,
): ExitInput {
  if (input.unit === '$') return priceInput(value);
  // Pin the reference as typing starts. A background tick must not change a pending order.
  const reference = replace || !input.value ? indicative(mark, tick) || input.reference : input.reference;
  const leg: Exit = { value, unit: '%' };
  const price = trigger(
    { takeProfit: leg, stopLoss: leg, side: long ? 'long' : 'short' },
    field === 'tp' ? 'takeProfit' : 'stopLoss',
    reference,
    tick,
  );
  return { unit: '%', value, price, reference };
}
export function exitAction(before: ExitFields, next: ExitFields) {
  const removed = !!((before.tp && !next.tp) || (before.sl && !next.sl));
  const all = !next.tp && !next.sl;
  const names = (f: ExitFields) => (f.tp && f.sl ? 'TP and SL' : f.tp ? 'TP' : f.sl ? 'SL' : 'TP and SL');
  if (removed && all) return 'remove ' + names(before);
  if (removed && (!next.tp ? before.sl === next.sl : before.tp === next.tp))
    return 'remove ' + (!next.tp ? 'TP' : 'SL');
  if (removed) return 'update TP and SL';
  return (before.tp || before.sl ? 'update ' : 'place ') + names(next);
}
export function setupRent(
  data: {
    account?: { authority: string; traderPdaIndex: number; traderSubaccountIndex: number };
    rentLamports?: string;
  },
  owner: string,
  index: number,
) {
  if (
    data?.account?.authority !== owner ||
    data.account.traderPdaIndex !== 0 ||
    data.account.traderSubaccountIndex !== index ||
    typeof data.rentLamports !== 'string' ||
    !/^(0|[1-9]\d{0,19})$/.test(data.rentLamports)
  )
    throw Error('Setup unavailable');
  return data.rentLamports;
}
