import type { ReactNode } from 'react';

export type ShortcutOption = { id: string; label: string };

export type ShortcutSection = {
  options: ShortcutOption[];
  defaults: string[];
  render: (ids: readonly string[]) => ReactNode;
  loading: boolean;
  error?: string;
  retry: () => void;
};
