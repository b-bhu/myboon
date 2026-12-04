import type { SwapToken } from '@/features/swap/swap.types';

export interface PickerSection {
  title: string;
  tokens: SwapToken[];
}

export interface PickerView {
  sections: PickerSection[];
  /** The remote search has answered for the text in the box (not an older query). */
  answered: boolean;
  /** Nothing to show and the remote search has answered: the only time "No tokens found" is right. */
  none: boolean;
}

function matches(token: SwapToken, needle: string): boolean {
  return (
    token.symbol.toLowerCase().includes(needle) ||
    token.name.toLowerCase().includes(needle) ||
    // A mint matches only when pasted whole; a fragment would match random tokens.
    token.address.toLowerCase() === needle
  );
}

/**
 * What the token sheet lists (spec 3.4). Empty box: "Your tokens", then "Popular".
 * Typing: held tokens that match come first, instantly and locally; the remote
 * rows follow once they arrive. Remote rows from an older query stay on screen
 * until the answer for the new one lands, so the list never blanks.
 */
export function buildPickerView(input: {
  query: string;
  held: SwapToken[];
  remote: SwapToken[];
  remoteFor: string;
}): PickerView {
  const query = input.query.trim();
  const needle = query.toLowerCase();
  const local = needle ? input.held.filter((token) => matches(token, needle)) : input.held;
  const shown = new Set(local.map((token) => token.address));
  const remote = input.remote.filter((token) => !shown.has(token.address));
  const sections: PickerSection[] = [];
  if (local.length > 0) sections.push({ title: 'Your tokens', tokens: local });
  if (remote.length > 0) sections.push({ title: needle ? 'More tokens' : 'Popular', tokens: remote });
  const answered = input.remoteFor === query;
  return { sections, answered, none: answered && sections.length === 0 };
}
