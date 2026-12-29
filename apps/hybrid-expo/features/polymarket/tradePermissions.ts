import * as sdk from '@polymarket/client';
import { fetchWithTimeout } from '@/lib/api';
import { resolvePolygonRpcUrl } from '@/lib/rpc';

// Use the same production defaults as both app SDK clients. No API response
// or route parameter can choose the token, spender, operator or RPC endpoint.
// 0.24.0 exports these codecs at runtime but hides them and the returned
// contracts from its declarations. Keep that boundary local and fail shut.
type Contracts = Required<NonNullable<Parameters<typeof sdk.forkEnvironmentConfig>[0]['contracts']>>;
type Call = (token: string, owner: string, operator: string) => { data: string; to: string };
const readCodec = sdk as typeof sdk & {
  erc1155IsApprovedForAllCall: Call; erc20AllowanceCall: Call;
  decodeErc20AllowanceResult: (result: string) => bigint;
  decodeErc1155IsApprovedForAllResult: (result: string) => boolean;
};
const env = sdk.forkEnvironmentConfig({ name: 'trading-permission-read' });
export const permissionContracts = (env as typeof env & { contracts: Contracts }).contracts;
const contracts = permissionContracts;
const max = 2n ** 256n - 1n;
export type PermissionScope = 'v1' | 'v1-neg-risk' | 'v2';

function pair(exchange: 'standardExchange' | 'negRiskExchange' | 'negRiskAdapter' | 'exchangeV3', label: string) {
  const spender = contracts?.[exchange];
  const token = exchange === 'exchangeV3' ? contracts?.positionManager : contracts?.conditionalTokens;
  return [
    { standard: 'erc20', token: contracts?.collateralToken, spender, label,
      subject: 'erc20:' + contracts?.collateralToken + ':' + spender },
    { standard: 'erc1155', token, spender, label, subject: 'erc1155:' + token + ':' + spender },
  ] as const;
}
const required = {
  v1: pair('standardExchange', 'Standard exchange'),
  'v1-neg-risk': [...pair('negRiskExchange', 'Neg risk exchange'), ...pair('negRiskAdapter', 'Neg risk adapter')],
  v2: pair('exchangeV3', 'V2 exchange'),
};
export function permission(subject: string) {
  const grant = Object.values(required).flat().find(g => g.subject === subject);
  if (!grant || ![grant.token, grant.spender].every(value => /^0x[a-f0-9]{40}$/i.test(value))) {
    throw Error('Unknown trading permission');
  }
  return grant;
}

// The SDK's cached approval list can lag a revocation, includes unrelated
// products and omits the neg-risk adapter. Verify the exact SDK-encoded calls.
export async function hasPermission(wallet: string, subject: string, read = fetchWithTimeout) {
  const grant = permission(subject);
  if (!/^0x[a-f0-9]{40}$/i.test(wallet)) throw Error('Unknown wallet');
  const call = grant.standard === 'erc20'
    ? readCodec.erc20AllowanceCall(grant.token, wallet, grant.spender)
    : readCodec.erc1155IsApprovedForAllCall(grant.token, wallet, grant.spender);
  const response = await read(resolvePolygonRpcUrl(), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [call, 'latest'] }),
  });
  if (!response.ok) throw Error('Cannot read permissions');
  const { id, error, result } = await response.json();
  if (id !== 1 || error || typeof result !== 'string' || !/^0x[a-f0-9]{64}$/i.test(result)) {
    throw Error('Invalid permissions read');
  }
  return grant.standard === 'erc20'
    ? readCodec.decodeErc20AllowanceResult(result) === max
    : readCodec.decodeErc1155IsApprovedForAllResult(result) === true;
}

async function missing(wallet: string, grants: readonly ReturnType<typeof permission>[], read: typeof fetchWithTimeout) {
  const approved = await Promise.all(grants.map(grant => hasPermission(wallet, grant.subject, read)));
  return grants.filter((_, i) => !approved[i]);
}

// Selling transfers outcome tokens. Neither a pUSD allowance nor an
// approval for an exchange on another protocol can authorize that transfer.
export async function missingSalePermissions(wallet: string, scope: PermissionScope, read = fetchWithTimeout) {
  const grants = required[scope].filter(grant => grant.standard === 'erc1155');
  if (!grants.length) throw Error('Missing outcome operator');
  return missing(wallet, grants, read);
}

export function missingPermissions(wallet: string, scope: PermissionScope, read = fetchWithTimeout) {
  return missing(wallet, required[scope], read);
}

export function missingBuyPermissions(wallet: string, scope: PermissionScope, read = fetchWithTimeout) {
  return missing(wallet, required[scope].filter(grant => grant.standard === 'erc20'), read);
}
