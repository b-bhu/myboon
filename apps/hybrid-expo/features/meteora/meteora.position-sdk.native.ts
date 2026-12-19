import { MeteoraSdkClient } from '@myboon/shared/meteora';
import { METEORA_RPC_URL, METEORA_RPC_WS_URL } from './meteora.config';

// The chart and Manage sheet can share one verified unsigned position read.
export const positionSdk = new MeteoraSdkClient({
  rpcUrl: METEORA_RPC_URL,
  rpcWsUrl: METEORA_RPC_WS_URL,
  network: 'mainnet-beta',
});
