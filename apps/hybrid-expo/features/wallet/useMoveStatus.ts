/**
 * useMoveStatus — poll `GET /wallet/move/status/:requestId` while a Move runs
 * (issue #817, mock frame "In progress": the slider shows "Step n of N" and
 * the step).
 *
 * After #816's confirmed send the panel hands this hook the kept Relay
 * request id and the quote it came from. The first poll goes out at once and
 * then one every `MOVE_POLL_INTERVAL_MS` (3 s, the #817 decision), each
 * through `fetchWithTimeout` with the session identity headers (`api
 * rate-limits the route per client`). `notFound: true` keeps polling — the id
 * is not in Relay's ledger yet, not an error (`state` stays `pending`, so
 * does a `relayStatus: 'failure'` without `refundFailReason`: Relay can
 * retry it). The last status stops the poll; the cap (`MOVE_POLL_CAP_MS`,
 * 10 minutes, including a stream of `notFound` or `unknown`) stops it too —
 * `capped` turns true, the strong line becomes "Still running" and polling
 * does not resume by itself.
 *
 * A failed poll (network error, HTTP failure, unusable answer) retries on
 * the next tick and the last step stays on screen: `progress` only changes
 * when a status lands. Answers are applied in fire order, so a slow older
 * call can never drag the slider back. `lastStatus` holds the newest status
 * received — the one #818 (done or failed screens) hands on.
 */

import { useEffect, useState } from 'react';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { apiClientSessionHeaders } from '@/lib/api-client-session';
import type { WalletMoveQuote, WalletMoveStatus } from '@myboon/shared/wallet-move';

import { MOVE_POLL_CAP_MS, MOVE_POLL_CAP_TICKS, MOVE_POLL_INTERVAL_MS, moveStepLabel, type MoveProgressLabel } from './move-status';

export interface UseMoveStatusInput {
  /** The Relay request id #816 kept after the confirmed send; null polls nothing. */
  requestId: string | null
  /** The quote the id came from — its passed-through Relay steps give N; a gone quote falls back to N = 2. */
  quote: Pick<WalletMoveQuote, 'step'> | null
}

export interface UseMoveStatusResult {
  /** The slider's "Step n of N" over the step name; null until the first status answers (the #816 stand-in holds the row). */
  progress: MoveProgressLabel | null
  /** True once the cap stopped a poll that never saw `final`. */
  capped: boolean
  /** The newest status the poller received — the one #818 hands on. */
  lastStatus: WalletMoveStatus | null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The route's answer or nothing: a shape that misses its requestId, state,
 * relayStatus or final flag is an unusable answer and polls again.
 */
function isMoveStatusAnswer(value: unknown): value is WalletMoveStatus {
  if (!isRecord(value)) return false;
  return (
    typeof value.requestId === 'string' &&
    (value.state === 'pending' || value.state === 'done' || value.state === 'failed') &&
    typeof value.relayStatus === 'string' &&
    typeof value.final === 'boolean' &&
    Array.isArray(value.txHashes)
  );
}

export function useMoveStatus({ requestId, quote }: UseMoveStatusInput): UseMoveStatusResult {
  const [lastStatus, setLastStatus] = useState<WalletMoveStatus | null>(null);
  const [capped, setCapped] = useState(false);

  useEffect(() => {
    setLastStatus(null);
    setCapped(false);
    if (requestId === null) return;

    // A generation flag drops every answer that belongs to a stopped poll:
    // one whose cap ticked out, or one from a request id this effect no
    // longer runs for.
    let live = true;
    let fired = 0;
    let applied = 0;
    let intervalId: ReturnType<typeof setInterval> | undefined;

    const stopPolling = (): void => {
      live = false;
      if (intervalId !== undefined) clearInterval(intervalId);
    };

    const poll = async (): Promise<void> => {
      const call = ++fired;
      try {
        const response = await fetchWithTimeout(
          `${resolveApiBaseUrl()}/wallet/move/status/${encodeURIComponent(requestId)}`,
          { method: 'GET', headers: { accept: 'application/json', ...apiClientSessionHeaders() } },
        );
        if (!live || !response.ok) return; // a failed poll retries on the next tick
        const answer: unknown = await response.json();
        if (!live || call <= applied || !isMoveStatusAnswer(answer)) return;
        applied = call;
        setLastStatus(answer);
        if (answer.final) stopPolling(); // the poll stops; the last status stays for #818
      } catch {
        // The next tick retries; the last step stays on screen.
      }
    };

    intervalId = setInterval(() => {
      if (!live) {
        stopPolling();
        return;
      }
      if (fired >= MOVE_POLL_CAP_TICKS) {
        stopPolling();
        setCapped(true);
        return;
      }
      void poll();
    }, MOVE_POLL_INTERVAL_MS);
    void poll(); // the first answer lands inside one round trip, not two intervals

    return () => {
      stopPolling();
    };
  }, [requestId]);

  return {
    lastStatus,
    capped,
    progress: lastStatus === null ? null : moveStepLabel(lastStatus, quote, capped ? MOVE_POLL_CAP_MS : 0),
  };
}
