import { useCallback, useEffect, useMemo, useState } from 'react';

export type TimeBounds = { start: number; end: number };

export function clampTime(time: number, bounds: TimeBounds) {
  return Math.max(bounds.start, Math.min(bounds.end, time));
}

/** Map a horizontal coordinate into the visible UTC window and snap to an available instant. */
export function timeAtPosition(x: number, width: number, bounds: TimeBounds, times: readonly number[]) {
  if (!times.length || width <= 0) return null;
  const raw = bounds.start + (bounds.end - bounds.start) * Math.max(0, Math.min(1, x / width));
  const target = clampTime(raw, bounds);
  let best = times[0]!;
  for (const time of times) {
    if (Math.abs(time - target) < Math.abs(best - target)) best = time;
  }
  return best;
}

export function stepTime(times: readonly number[], selected: number | null, direction: -1 | 1) {
  if (!times.length) return null;
  if (selected === null) return direction < 0 ? times[Math.max(0, times.length - 2)]! : null;
  const index = times.indexOf(selected);
  if (index < 0) return null;
  const next = index + direction;
  return next >= 0 && next < times.length - 1 ? times[next]! : null;
}

export function useTimeScrubber({
  times,
  bounds,
  width,
  resetKey = '',
}: {
  times: readonly number[];
  bounds: TimeBounds;
  width: number;
  resetKey?: string;
}) {
  const [selectedTime, setSelectedTime] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const signature = `${resetKey}|${bounds.start}|${bounds.end}|${times.join(',')}`;
  useEffect(() => {
    setSelectedTime(null);
    setDragging(false);
  }, [signature]);
  const chooseAt = useCallback(
    (x: number, measuredWidth = width) => {
      setSelectedTime(timeAtPosition(x, measuredWidth, bounds, times));
    },
    [bounds, times, width],
  );
  const begin = useCallback(
    (x: number, measuredWidth = width) => {
      setDragging(true);
      chooseAt(x, measuredWidth);
    },
    [chooseAt, width],
  );
  const move = useCallback(
    (x: number, measuredWidth = width) => {
      if (dragging) chooseAt(x, measuredWidth);
    },
    [chooseAt, dragging, width],
  );
  const cancel = useCallback(() => {
    setDragging(false);
    setSelectedTime(null);
  }, []);
  const end = useCallback(() => {
    setDragging(false);
    setSelectedTime(null);
  }, []);
  const previous = useCallback(() => setSelectedTime((time) => stepTime(times, time, -1)), [times]);
  const next = useCallback(() => setSelectedTime((time) => stepTime(times, time, 1)), [times]);
  const indexAt = useMemo(
    () => (time: number | null, rowTimes: readonly number[]) =>
      time === null ? null : rowTimes.indexOf(time),
    [],
  );
  return { selectedTime, dragging, begin, move, cancel, end, previous, next, indexAt };
}
