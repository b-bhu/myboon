import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatAtomicAmount } from '@/features/swap/swap.math';
import { amountAtPercent } from '../move/move-amount';
import { sendShare } from '../send-panel.state';

// The quote and run always see the committed draft. A native gesture can
// outlive the slider which started it, including across A -> B -> A changes.
export function useMoveSizing({
  source,
  hidden,
  available,
  decimals,
  amount,
  typed,
  locked,
  interrupt,
  commit,
}: {
  source: string;
  hidden: boolean;
  available: string | null;
  decimals: number;
  amount: string;
  typed: string | null;
  locked: boolean;
  interrupt: () => void;
  commit: (amount: string) => void;
}) {
  const enabled = !locked && available !== null && BigInt(available) > 0n;
  const scope = useMemo(
    () => ({ source, hidden, available, decimals, enabled }),
    [source, hidden, available, decimals, enabled],
  );
  const gesture = useRef<typeof scope | null>(null);
  const live = useRef<typeof scope | null>(null);
  const [drag, setDrag] = useState<{ percent: number | null } | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  useLayoutEffect(() => {
    live.current = scope;
    setDrag(null);
    return () => {
      live.current = null;
      gesture.current = null;
    };
  }, [scope]);
  useLayoutEffect(() => setChoice(null), [hidden, available, source, decimals]);
  const size = (percent: number) =>
    formatAtomicAmount(amountAtPercent(available, percent) ?? '0', decimals, decimals);
  const preview = drag?.percent ?? null;
  const requested = preview ?? choice;
  const share = sendShare(typed, available, hidden ? requested : preview);
  return {
    dragging: drag !== null,
    displayAmount: preview === null ? amount : size(preview),
    reset: () => {
      gesture.current = null;
      setDrag(null);
      setChoice(null);
    },
    slider: {
      integrated: true,
      min: 0,
      max: 100,
      step: 1,
      maskValue: hidden && requested === null,
      value: hidden ? (requested ?? 0) : share.value,
      disabled: !enabled,
      formatLabel: () => share.label,
      shortcuts: [
        { label: '25%', value: 25 },
        { label: '50%', value: 50 },
        { label: '75%', value: 75 },
        { label: 'Max', value: 100 },
      ],
      onStart: () => {
        if (!enabled || live.current !== scope) return;
        interrupt();
        gesture.current = scope;
        setDrag({ percent: null });
      },
      onChange: (percent: number) => {
        if (gesture.current === scope) setDrag({ percent });
      },
      onCancel: () => {
        if (gesture.current !== scope) return;
        gesture.current = null;
        setDrag(null);
      },
      onEnd: (percent: number) => {
        if (gesture.current !== scope) return;
        gesture.current = null;
        setDrag(null);
        setChoice(hidden ? percent : null);
        commit(size(percent));
      },
    },
  };
}
