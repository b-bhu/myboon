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

/** Unlike the routed sheet, Wallet only accepts the current query's results. */
export function walletPickerRows({
  pay, current, opposite, held, remote, query,
}: {
  pay: boolean;
  current: SwapToken;
  opposite: string;
  held: SwapToken[];
  remote: SwapToken[];
  query: string;
}) {
  const mint = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(query);
  const text = query.toLowerCase();
  const eligible = new Map<string, SwapToken>();
  const discoveries = new Map<string, SwapToken>();
  if (!pay) {
    for (const token of remote) {
      if (!discoveries.has(token.address)) discoveries.set(token.address, token);
    }
  }
  function add(token: SwapToken) {
    if (token.address === opposite || eligible.has(token.address)) return;
    if (pay && (!/^\d+$/.test(token.balanceAtomic ?? '') || BigInt(token.balanceAtomic!) <= 0n)) return;
    // Provider aliases can match a holding even when its local display name differs.
    const match = mint
      ? token.address === query
      : discoveries.has(token.address) || token.symbol.toLowerCase().includes(text) || token.name.toLowerCase().includes(text);
    if (match) eligible.set(token.address, token);
  }
  for (const token of held) add(token);
  if (!pay) {
    add(current);
    for (const token of discoveries.values()) add(token);
  }

  // Compare across the complete result set, including pages the user has yet to reveal.
  const tickerCounts = new Map<string, number>();
  const shortCounts = new Map<string, number>();
  const rows = Array.from(eligible.values(), (token) => {
    const { address } = token;
    const ticker = token.symbol.trim().toLowerCase();
    const short = address.length > 10 ? address.slice(0, 4) + '…' + address.slice(-4) : address;
    const key = ticker + ':' + short;
    tickerCounts.set(ticker, (tickerCounts.get(ticker) ?? 0) + 1);
    shortCounts.set(key, (shortCounts.get(key) ?? 0) + 1);
    return { token, ticker, short, key };
  });
  const active = rows.findIndex(({ token }) => token.address === current.address);
  if (active > 0) rows.unshift(...rows.splice(active, 1));
  return rows.map(({ token, ticker, short, key }) => ({
    token,
    mintLabel: tickerCounts.get(ticker) === 1 ? null : shortCounts.get(key) === 1 ? short : token.address,
  }));
}
