import type { PoolReading } from './pool-comparison';
import type { ReactNode } from 'react';

export type ShortcutOption = { id: string; label: string };

export type ShortcutSection = {
  comparison?: PoolReading;
  pairIcons?: [string | undefined, string | undefined];
  // Picker metadata belongs to the current read, never the persisted pin.
  pickerValues?: Record<string, string>;
  pickerIcons?: Record<string, string | undefined>;
  options: ShortcutOption[];
  defaults: string[];
  render: (ids: readonly string[]) => ReactNode;
  loading: boolean;
  error?: string;
  retry: () => void;
};
