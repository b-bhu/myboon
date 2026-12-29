/**
 * useMoveQuote2 (issue #1048): the Move slider's hook over quoteMove.
 *
 * Debounced 300 ms (`MOVE_QUOTE_DEBOUNCE_MS`) after the plan or the amount
 * changes, and re-quoted every 10 s (`MOVE_QUOTE_REFRESH_MS`) while it can
 * quote. Same-trust rule as ./useMoveQuote: a refresh, a wait or a failed
 * quote never blanks a quote already shown — `quote` stays until a new one
 * replaces it, with `refreshing: true` while a new one is loading and
 * `error` holding the failed quote's plain message. Nothing to quote (a
 * rejected plan or no amount) resets clean: quote null, refreshing false,
 * error null.
 *
 * `deps` pass straight to quoteMove (`tokens`, `recipients`, the injected
 * quote functions); they are read at quote time, and their identity does not
 * restart the effect.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { usableQuote } from './move-review';
import type { MovePlan } from './move-plan';
import type { MoveQuote, MoveQuoteDeps } from './move-quote';
import { MOVE_QUOTE_DEBOUNCE_MS, MOVE_QUOTE_REFRESH_MS, quoteMove } from './move-quote';

export interface UseMoveQuote2 {
  expires?: number;
  /** Changes even when the next response repeats all displayed values. */
  attempt: number;
  /** Last validated estimate for the current draft. */
  quote: MoveQuote | null;
  /** A new quote is loading; the held quote is stale but still shown. */
  refreshing: boolean;
  /** The last quote attempt's plain failure message; the held quote stays. */
  error: string | null;
}

const hasAmount = (amount: number | string): boolean => {
  const value = typeof amount === 'string' ? Number(amount.trim()) : amount;
  return Number.isFinite(value) && value > 0;
};

const hasSteps = (plan: MovePlan): boolean => plan.ok && plan.steps.length > 0;

export function useMoveQuote2(plan: MovePlan, amount: number | string, deps: MoveQuoteDeps = {}, draftKey?: string): UseMoveQuote2 {
  const quotable = hasSteps(plan) && hasAmount(amount);
  // Scope by opening, not by equality. Returning to A after B needs fresh evidence,
  // while a retry within A keeps only its last validated estimate.
  const scope = useMemo(() => ({ draftKey, quotable }), [draftKey, quotable]);
  const request = useMemo(() => ({ scope, plan, amount }), [scope, plan, amount]);
  const [result, setResult] = useState<(UseMoveQuote2 & { request: typeof request }) | null>(null);
  const attempt = useRef(0);
  const latestDeps = useRef(deps);
  latestDeps.current = deps;

  useEffect(() => {
    if (!request.scope.quotable) return;
    let cancelled = false;
    const run = async () => {
      if (cancelled) return;
      const token = ++attempt.current;
      setResult((previous) => ({
        request, attempt: token, refreshing: true, error: null,
        quote: previous?.request.scope === request.scope ? previous.quote : null,
      }));
      try {
        const expires = Date.now() + MOVE_QUOTE_REFRESH_MS;
        const next = await quoteMove(request.plan, request.amount, latestDeps.current);
        if (cancelled || token !== attempt.current) return;
        if (!usableQuote(request.plan, next)) throw new Error('Quote unavailable');
        setResult({ request, attempt: token, quote: next, refreshing: false, error: null, expires });
      } catch (err) {
        if (cancelled || token !== attempt.current) return;
        const error = err instanceof Error && err.message ? err.message : 'The quote is unavailable right now. Try again.';
        setResult((previous) => previous?.request === request ? { ...previous, refreshing: false, error } : previous);
      }
    };
    const debounce = setTimeout(run, MOVE_QUOTE_DEBOUNCE_MS);
    const refresh = setInterval(run, MOVE_QUOTE_REFRESH_MS);
    return () => {
      cancelled = true;
      clearTimeout(debounce);
      clearInterval(refresh);
    };
  }, [request]);

  const current = result?.request === request ? result : null;
  return {
    expires: current?.expires,
    attempt: current?.attempt ?? 0,
    quote: quotable && result?.request.scope === scope ? result.quote : null,
    refreshing: quotable && (!current || current.refreshing),
    error: current?.error ?? null,
  };
}
