import { useLayoutEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { withdrawal } from '@/features/perps/profile/model';
import { account } from '@/features/perps/profile/reads';
import { phoenixLimit } from '../phoenix-cash';

type Check = {
  owner: string;
  session: string;
  summary: WalletSummary;
  cap: number | null;
  expires: number;
  valid: () => boolean;
};

const foreground = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';

/** Only the selected Wallet withdrawal needs a second read. Each refresh,
 * account/session change or foreground transition invalidates its prior hold. */
export function usePhoenixWithdrawal(
  owner: string | null,
  session: string,
  summary: WalletSummary | null,
  displayed: number | null,
) {
  const [result, setResult] = useState<Check | null>(null);
  const [epoch, refresh] = useState(0);
  useLayoutEffect(() => {
    setResult(null);
    if (!owner || !summary || !displayed) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh((n) => n + 1);
      else {
        ctrl.abort();
        setResult(null);
      }
    });
    const invalidate = () => {
      if (!ctrl.signal.aborted) setResult({ owner, session, summary, cap: null, expires: 0, valid: () => false });
    };
    if (foreground()) {
      void account(owner, ctrl.signal).then((data) => {
        if (ctrl.signal.aborted) return;
        const cap = phoenixLimit(data.accounts?.find((c) => c.subaccountIndex === 0)?.withdrawableUsdc);
        if (data.authority !== owner || data.traderPdaIndex !== 0 || data.status !== 'ready' ||
            data.pending !== null || cap === null || withdrawal(data, true) !== null ||
            data.accounts?.some((c) => !Number.isSafeInteger(c.subaccountIndex) || c.subaccountIndex < 0)) {
          invalidate();
          return;
        }
        const received = Date.now();
        const expires = received + 30_000;
        const valid = () => !ctrl.signal.aborted && foreground() && Date.now() >= received && Date.now() < expires;
        setResult({ owner, session, summary, cap: Math.min(displayed, cap), expires, valid });
        timer = setTimeout(invalidate, 30_000);
      }).catch(invalidate);
    }
    return () => {
      ctrl.abort();
      subscription.remove();
      clearTimeout(timer);
    };
  }, [owner, session, summary, displayed, epoch]);

  return result && result.owner === owner && result.session === session && result.summary === summary
    ? result
    : null;
}
