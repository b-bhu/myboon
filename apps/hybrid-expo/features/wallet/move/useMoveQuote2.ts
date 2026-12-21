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

import { useEffect, useRef, useState } from 'react';
import type { MovePlan } from './move-plan';
import type { MoveQuote, MoveQuoteDeps } from './move-quote';
import { MOVE_QUOTE_DEBOUNCE_MS, MOVE_QUOTE_REFRESH_MS, quoteMove } from './move-quote';

export interface UseMoveQuote2 {
  /** The last quote; stays until a new one replaces it, never blanks. */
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
  // Refreshes can keep showing an earlier estimate for the same draft only.
  const [estimate, setEstimate] = useState<{quote: MoveQuote; key?: string} | null>(null);
  const quote = estimate && estimate.key === draftKey ? estimate.quote : null;
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Latest inputs, for the 10 s refresh and the debounced quotes.
  const inputsRef = useRef({ plan, amount, deps });
  inputsRef.current = { plan, amount, deps };
  // A run token handed to each quote run; a run settles only when its token
  // is still current, so a late answer for old inputs is never shown.
  const runToken = useRef(0);

  const quotable = hasSteps(plan) && hasAmount(amount);

  useEffect(() => {
    if (!quotable) {
      // Nothing to quote: clean idle, the stale price is cleared.
      runToken.current += 1;
      setRefreshing(false);
      setError(null);
      setEstimate(null);
      return;
    }

    // A new attempt is starting: the held quote is stale but stays visible.
    setRefreshing(true);

    const run = async (token: number): Promise<void> => {
      setRefreshing(true);
      try {
        const next = await quoteMove(inputsRef.current.plan, inputsRef.current.amount, inputsRef.current.deps);
        if (token !== runToken.current) return;
        setEstimate({quote:next,key:draftKey});
        setError(null);
        setRefreshing(false);
      } catch (err) {
        if (token !== runToken.current) return;
        // The failure surfaces as `error`; the held quote is never blanked.
        setError(err instanceof Error ? err.message : 'The quote is unavailable right now. Try again.');
        setRefreshing(false);
      }
    };

    const debounce = setTimeout(() => void run(++runToken.current), MOVE_QUOTE_DEBOUNCE_MS);
    const refresh = setInterval(() => void run(++runToken.current), MOVE_QUOTE_REFRESH_MS);
    return () => {
      clearTimeout(debounce);
      clearInterval(refresh);
      runToken.current += 1;
    };
  }, [quotable, plan, amount, draftKey]);

  return { quote, refreshing, error };
}
