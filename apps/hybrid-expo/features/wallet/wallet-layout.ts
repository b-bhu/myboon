import type { WalletActionMode } from './wallet-mode';

export type WalletEntry = 'amount' | 'search' | null;

export function walletLayout({
  foreground, mode, entry, searching,
}: {
  foreground: boolean;
  mode: WalletActionMode | null;
  entry: 'amount' | 'recipient' | null;
  searching: boolean;
}) {
  const search = foreground && mode === 'swap' && searching;
  const recipient = foreground && (mode === 'move' || mode === 'send') && entry === 'recipient';
  // The picker can temporarily cover an amount editor without destroying its draft.
  const entering = foreground && !!mode && !search && entry === 'amount';
  const homeEntry: WalletEntry = entering ? 'amount' : search || recipient ? 'search' : null;
  return {
    homeEntry,
    showActions: foreground && !!mode && !entering && !recipient,
    tray: { entering, searching: search, recipient },
  };
}

export function homeRows(entry: WalletEntry) {
  // The tray already measures the space left after native window resizing.
  return { header: entry !== 'amount', tabs: !entry, avoidKeyboard: !entry };
}
