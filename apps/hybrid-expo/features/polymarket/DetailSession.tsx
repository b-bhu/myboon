import { AccessDraftScope } from './AccessDraftSheet';
import type { ReactNode } from 'react';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { isPolymarketPreviewEnabled } from './navigationSession';

// A new wallet must never inherit another user's open sheet, pending connect
// intent or private selection. Keep the legacy subtree unchanged when disabled.
export function DetailSession({ children }: { children: ReactNode }) {
  if (!isPolymarketPreviewEnabled()) return children;
  return <WalletScope>{children}</WalletScope>;
}

function WalletScope({ children }: { children: ReactNode }) {
  const { signer, tradingAddress } = usePolymarketWallet();
  const key = signer ? `${signer.descriptor.address.toLowerCase()}:${tradingAddress ?? ''}` : 'guest';
  return <AccessDraftScope owner={key}>{children}</AccessDraftScope>;
}
