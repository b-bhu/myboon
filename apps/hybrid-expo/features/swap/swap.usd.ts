import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SwapControllerDependencies } from './swap.controller.dependencies';
import { formatAtomicAmount } from './swap.math';

export type DollarDraft = { text: string; typed: boolean };
export type PriceIssue = 'expired' | 'loading' | 'unavailable';

type ReadPrices = NonNullable<SwapControllerDependencies['fetchTokenPrices']>;
type Price = { usd: number; asOf: number; expires: number };
type Prices = Record<string, number | null>;

// Divide integer cents by the exact decimal rate. Round only once, down to lamports.
export function dollarsToSol(text: string, price: number) {
  if (!text) return '';
  const [whole, fraction = ''] = text.split('.');
  const cents = BigInt((whole || '0') + fraction.padEnd(2, '0'));
  const [base, exponent = '0'] = String(price).split('e');
  const scale = (base.split('.')[1]?.length ?? 0) - Number(exponent);
  const units =
    (cents * 10n ** BigInt(7 + Math.max(0, scale))) /
    (BigInt(base.replace('.', '')) * 10n ** BigInt(Math.max(0, -scale)));
  return formatAtomicAmount(units.toString(), 9, 9);
}

function solReference(
  response: Awaited<ReturnType<ReadPrices>>, sol: string, maxAge: number, fixtureTime?: number,
): Price | undefined {
  const matches = response.prices.filter(({ mint }) => mint === sol);
  const usd = matches.length === 1 ? matches[0].usdPrice : null;
  const asOf = 'asOf' in response
    ? typeof response.asOf === 'string' ? Date.parse(response.asOf) : NaN
    : fixtureTime;
  const now = Date.now();
  if (!usd || !Number.isFinite(usd) || usd <= 0 || !asOf || asOf > now || now >= asOf + maxAge) return;
  return { usd, asOf, expires: asOf + maxAge };
}

// Scope prices to one opening and pair. A stale response cannot revive a prior
// visit, even if the same pair is selected again before that response arrives.
export function useSwapPrices(
  read: ReadPrices, active: boolean, owner: string, pay: string, receive: string,
  solPay: boolean, maxAge: number, injected: boolean,
) {
  const [attempt, retry] = useState(0);
  const request = useMemo(
    () => ({ read, active, owner, pay, receive, solPay, maxAge, injected, attempt }),
    [read, active, owner, pay, receive, solPay, maxAge, injected, attempt],
  );
  const [result, save] = useState<{ request: typeof request; prices: Prices; rate?: Price; expired?: boolean }>();
  const current = result?.request === request ? result : undefined;
  const latest = useRef(current);
  latest.current = current;
  useEffect(() => {
    if (!request.active) return;
    let cancelled = false;
    const requestedAt = Date.now();
    void request.read([request.pay, request.receive]).then((response) => {
      if (cancelled) return;
      const prices = Object.fromEntries(response.prices.map((p) => [p.mint, p.usdPrice]));
      const rate = request.solPay
        ? solReference(response, request.pay, request.maxAge, request.injected ? requestedAt : undefined)
        : undefined;
      save({ request, prices, rate });
    }).catch(() => {
      if (!cancelled) save({ request, prices: {} });
    });
    return () => { cancelled = true; };
  }, [request]);
  useEffect(() => {
    if (!current?.rate) return;
    const timer = setTimeout(() => {
      save((value) => value === current ? { ...current, rate: undefined, expired: true } : value);
    }, Math.max(0, current.rate.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [current]);

  const refresh = useCallback(() => {
    if (!current || current !== latest.current) return;
    latest.current = undefined;
    retry((n) => n + 1);
  }, [current]);
  const fresh = useCallback(() => !!current?.rate && latest.current === current &&
    Date.now() >= current.rate.asOf && Date.now() < current.rate.expires, [current]);
  const issue: PriceIssue | undefined = !solPay || fresh() ? undefined :
    !current ? 'loading' : current.rate || current.expired ? 'expired' : 'unavailable';
  const prices: Prices = current?.prices ?? {};
  return { prices: issue ? { ...prices, [pay]: null } : prices, issue, refresh, fresh };
}
