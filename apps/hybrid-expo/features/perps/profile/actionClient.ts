import AsyncStorage from '@react-native-async-storage/async-storage';
import { readSnapshot, tradeConnection } from '../trade/client';
import type { Markets } from './model';
import { profileReceipts } from './profileActions';

export function profileClient(
  owner: string,
  connection: Parameters<typeof tradeConnection>[0],
  active: () => boolean,
  markets: () => Markets,
) {
  return {
    owner,
    active,
    markets,
    store: profileReceipts(AsyncStorage, owner),
    rpc: tradeConnection(connection),
    read: (signature: string) => readSnapshot(owner, signature),
  };
}
