import type { MeteoraPortfolioPool } from '@myboon/shared/meteora';
import { MeteoraPositionRoute } from '@/features/wallet/app-view/MeteoraPositionDetail';
import { useWallet } from '@/hooks/useWallet';

// Keep the Profile entry point on the same address picker, quote and
// approval path as the pool and Wallet views.
export function MeteoraPositionActionSheet({
  visible, pool, onClose, onAddLiquidity, onChanged,
}: {
  visible: boolean;
  pool: MeteoraPortfolioPool | null;
  onClose: () => void;
  onAddLiquidity: (positionAddress: string) => void;
  onChanged: () => void;
}) {
  const wallet = useWallet();
  if (!visible || !pool || !wallet.address) return null;
  return <MeteoraPositionRoute
    key={wallet.address + pool.poolAddress}
    target={{ walletAddress: wallet.address, poolAddress: pool.poolAddress, poolName: pool.pair }}
    onBack={onClose} onChanged={onChanged} onAddLiquidity={onAddLiquidity}
  />;
}
