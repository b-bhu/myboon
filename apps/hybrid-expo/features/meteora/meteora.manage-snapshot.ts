import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import type { ManageSnapshot } from './meteora.manage-local';

export async function loadManageSnapshot(
  _wallet: string, _position: WalletMeteoraPosition, _refresh = false,
): Promise<ManageSnapshot> {
  throw new Error('Manage this position in the mobile app.');
}

export function invalidateManageSnapshot() {
  // Only native clients cache position snapshots.
}
