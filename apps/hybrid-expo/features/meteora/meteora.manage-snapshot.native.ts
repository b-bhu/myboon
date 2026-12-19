import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { positionSdk } from './meteora.position-sdk.native';
import type { ManageSnapshot } from './meteora.manage-local';

export async function loadManageSnapshot(
  wallet: string, position: WalletMeteoraPosition, refresh = false,
): Promise<ManageSnapshot> {
  const snapshot = await positionSdk.readManageSnapshot(position.poolAddress, position.address, wallet, refresh);
  if (snapshot.data.lowerBinId !== position.lowerBinId || snapshot.data.upperBinId !== position.upperBinId) {
    throw new Error('Position range changed. Refresh your positions.');
  }
  return snapshot;
}

export function invalidateManageSnapshot() {
  positionSdk.clearPoolCache();
}
