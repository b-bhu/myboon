import { AccessDraftScope } from './AccessDraftSheet';
import { Fragment, type ReactNode } from 'react';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { isPolymarketPreviewEnabled } from './navigationSession';

// A new wallet must never inherit another user's open sheet, pending connect
// intent or private selection. Keep the legacy subtree unchanged when disabled.
export function DetailSession({ children }: { children: ReactNode }) {
  if (!isPolymarketPreviewEnabled()) return children;
  return <AccessDraftScope><WalletScope>{children}</WalletScope></AccessDraftScope>;
}

function WalletScope({ children }: { children: ReactNode }) {
  const { signer, tradingAddress } = usePolymarketWallet();
  const key = signer ? `${signer.descriptor.address.toLowerCase()}:${tradingAddress ?? ''}` : 'guest';
  return <Fragment key={key}>{children}</Fragment>;
}
