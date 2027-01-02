import { allowsEntry } from '@/lib/app-availability';
import { ActivityType, OrderResponseErrorCode, OrderSide, OrderType, PositionStatus, SignatureType, WalletType } from '@polymarket/client';
import { fetchBalanceAllowance, fetchTransaction } from '@polymarket/client/actions';
import type { Activity, Position, SecureClient, TransactionHandle } from '@polymarket/client';
import { resolveApiBaseUrl, fetchWithTimeout } from '@/lib/api';
import { normalizePolymarketError } from './polymarket.errors';
import { POLYMARKET_BUILDER_CODE } from './polymarket.signing';
import { validGtd } from './datedOrder';
import { legacyAllowed, recoveryRequired } from './legacyDispatch';
import type { DispatchContext, OperationAttempt, OperationOwner, OperationResult } from './operationGuard';
import type { OrderEvidence } from './orderReceipt';
import type { OrderSnapshot } from './orderLifecycle';
import { withdrawalImpactError } from './withdraw-impact';
import {
  mapSdkPosition,
  sumReadyToCollect,
  summarizeHeldPositions,
  walkAllPages,
} from '@myboon/shared/wallet-summary';

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;

  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export type PolymarketOperationStatus =
  | 'submitted'
  | 'waiting_to_match'
  | 'filled'
  | 'not_filled'
  | 'cancel_requested'
  | 'cancelled'
  | 'collecting'
  | 'bridging'
  | 'completed'
  | 'needs_signature'
  | 'failed';

export interface PolymarketOperationMeta {
  operationId?: string;
  status?: PolymarketOperationStatus;
  userMessage?: string;
  code?: string;
}

// --- One Tap Up/Down (Polymarket redesign PRD §2) ---

export interface UpDownRound {
  slug: string;
  asset: 'btc' | 'eth';
  duration: 'hourly' | 'daily';
  question: string;
  startDate: string | null;
  endDate: string | null;
  active: boolean | null;
  closed: boolean;
  volume24h: number | null;
  upPrice: number | null;
  downPrice: number | null;
  clobTokenIds: string[];
  conditionId: string | null;
  resolutionSource: string | null;
  rules: string | null;
  priceToBeat: number | null;
  priceToBeatSource: {
    value: number;
    source: string;
    symbol: string;
    interval: string;
    valueType: string;
    boundaryTime: string;
    observedAt: string;
  } | null;
  currentPrice: number | null;
  currentPriceSource: {
    value: number;
    source: string;
    symbol: string;
    observedAt: string;
  } | null;
}

export interface UpDownRounds {
  btc: { hourly: UpDownRound | null; daily: UpDownRound | null };
  eth: { hourly: UpDownRound | null; daily: UpDownRound | null };
}

export interface UpDownHistoryPoint {
  t: number;
  p: number;
}

export interface UpDownHistory {
  source: string;
  symbol: string;
  interval: string;
  points: UpDownHistoryPoint[];
  asset: 'btc' | 'eth';
  duration: 'hourly' | 'daily';
  slug: string;
  startDate: string;
  endDate: string;
  priceToBeat: number | null;
  currentPrice: number | null;
}

export { fetchFeaturedMarkets } from './catalog/feed';
export { fetchUpDownRounds, fetchUpDownHistory } from './catalog/crypto';
export {
  fetchPolymarketSearch,
  type PolymarketSearchEvent,
  type PolymarketSearchResponse,
  type PolymarketSearchTag,
  type PolymarketSearchTeam,
} from './catalog/search';

export {
  fetchCuratedMarketDetail,
  fetchSportMarketDetail,
  fetchLivePrices,
  fetchPriceHistory,
  fetchOrderbook,
  fetchOrderbooks,
} from './catalog/reads';

export interface PlaceBetParams {
  tokenID: string;
  price: number;
  size?: number;
  amount?: number;
  /** Reviewed fee-inclusive cap for market buys. Defaults to amount for legacy tickets. */
  maxSpend?: number;
  side: 'BUY' | 'SELL';
  negRisk?: boolean;
  orderType?: 'GTC' | 'GTD' | 'FOK' | 'FAK';
  /** Unix seconds. Required by the CLOB when orderType is GTD. */
  expiration?: number;
}

export interface PlaceBetResult extends PolymarketOperationMeta {
  /** Exact dated row, when already available. Original size is not a fill. */
  datedOrder?: OpenOrder;
  orderID?: string;
  success: boolean;
  error?: string;
  estimatedPrice?: number;
  executionPrice?: number;
  shares?: number;
  amount?: number;
  expectedPayout?: number;
  tradeIds?: string[];
}

function orderSignatureType(walletType: WalletType) {
  switch (walletType) {
    case WalletType.EOA: return SignatureType.EOA;
    case WalletType.POLY_PROXY: return SignatureType.POLY_PROXY;
    case WalletType.GNOSIS_SAFE: return SignatureType.POLY_GNOSIS_SAFE;
    case WalletType.DEPOSIT_WALLET: return SignatureType.POLY_1271;
    default: return null;
  }
}

/** Preview only. Keep the SDK signature in memory and separate signing from
 * submission so a delayed wallet prompt cannot authorize a changed review. */
export async function postReviewedOrder(
  client: SecureClient, owner: OperationOwner, params: PlaceBetParams,
  expected: { maker: bigint; taker: bigint; builder: string; expires: number },
  attempt: DispatchContext, verify: () => Promise<boolean>,
  accepted?: (ack: Extract<Awaited<ReturnType<SecureClient['postOrder']>>, { ok: true }>) => void,
): Promise<OperationResult> {
  // Keep risk-reducing sales available. A restored ticket cannot authorize new exposure.
  if (params.side !== 'SELL' && !allowsEntry('polymarket')) return 'failed';
  const { walletType } = client.account;
  const signatureType = orderSignatureType(walletType);
  if (signatureType === null || !params.orderType || params.orderType === 'FAK') return 'failed';
  // For deposit wallets the SDK embeds the contract as the order signer,
  // while the authenticated account signer remains the connected EOA.
  const orderSigner = signatureType === SignatureType.POLY_1271 ? owner.wallet : owner.signer;
  const valid = () => attempt.current() && Date.now() < expected.expires &&
    client.account.walletType === walletType &&
    owner.signer.toLowerCase() === client.account.signer.toLowerCase() &&
    owner.wallet.toLowerCase() === client.account.wallet.toLowerCase() &&
    (params.orderType !== 'GTD' || validGtd(params.expiration, Date.now()));
  if (!valid() || !(await verify()) || !valid() || expected.builder !== POLYMARKET_BUILDER_CODE ||
      expected.maker <= 0n || expected.taker <= 0n) return 'failed';
  const common = { assetId: params.tokenID, builderCode: expected.builder };
  const signed = params.orderType === 'FOK'
    ? await client.createMarketOrder(params.side === 'BUY' ? {
        ...common, side: OrderSide.BUY, orderType: OrderType.FOK, amount: params.amount!,
        maxSpend: params.maxSpend, maxPrice: params.price,
      } : {
        ...common, side: OrderSide.SELL, orderType: OrderType.FOK, shares: params.size!, minPrice: params.price,
      })
    : await client.createLimitOrder({
        ...common, side: params.side === 'BUY' ? OrderSide.BUY : OrderSide.SELL,
        size: params.size!, price: params.price, expiration: params.expiration,
      });
  if (!valid() || signed.maker.toLowerCase() !== owner.wallet.toLowerCase() ||
      signed.signatureType !== signatureType || signed.signer?.toLowerCase() !== orderSigner.toLowerCase() ||
      signed.tokenId !== params.tokenID || signed.side !== params.side || signed.orderType !== params.orderType ||
      signed.expiration !== (params.expiration ?? 0) || signed.builder !== expected.builder ||
      signed.makerAmount !== String(expected.maker) || signed.takerAmount !== String(expected.taker) ||
      !(await verify()) || !valid()) return 'failed';
  await attempt.beforeDispatch({ orderType: params.orderType });
  if (!valid()) return 'failed';
  const ack = await client.postOrder(signed);
  if (!ack.ok) {
    // Only a definite venue rejection proves no order was created.
    switch (ack.code) {
      case OrderResponseErrorCode.MARKET_NOT_READY:
      case OrderResponseErrorCode.INSUFFICIENT_BALANCE_OR_ALLOWANCE:
      case OrderResponseErrorCode.INVALID_NONCE:
      case OrderResponseErrorCode.INVALID_EXPIRATION:
      case OrderResponseErrorCode.POST_ONLY_WOULD_CROSS:
      case OrderResponseErrorCode.POST_ONLY_MODE:
        await attempt.recordIds({ refusal: 'rejected' });
        return 'failed';
      case OrderResponseErrorCode.FOK_NOT_FILLED:
      case OrderResponseErrorCode.FAK_NOT_FILLED:
      case OrderResponseErrorCode.CANCELED:
        await attempt.recordIds({ refusal: 'not_filled' });
        return 'failed';
      default:
        return 'pending';
    }
  }
  if (!ack.orderId) return 'pending';
  await attempt.recordIds({ orderId: ack.orderId, tradeIds: ack.tradeIds });
  if (attempt.current()) accepted?.(ack);
  // Acceptance is distinct from any match, fill or later settlement.
  return 'accepted';
}

export async function placeBet(client: SecureClient, params: PlaceBetParams): Promise<PlaceBetResult> {
  if (params.side !== 'SELL' && !allowsEntry('polymarket')) {
    return { success: false, status: 'not_filled', code: 'DISCOVERY_ONLY', error: 'New picks are unavailable in this build.' };
  }
  try {
    if (params.orderType === 'GTD' && !validGtd(params.expiration, Date.now())) {
      return { success: false, status: 'not_filled', code: 'INVALID_EXPIRATION',
        error: 'Dated orders require a verified expiry at least 3 minutes ahead.' };
    }
    const { signer, wallet } = client.account;
    const isMarket = params.orderType === 'FOK' || params.orderType === 'FAK';
    let estimatedPrice: number | undefined;
    if (isMarket) {
      estimatedPrice = await client.estimateMarketPrice(params.side === 'BUY'
        ? {
            assetId: params.tokenID,
            side: OrderSide.BUY,
            amount: params.amount ?? (params.size ?? 0) * params.price,
            orderType: params.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK,
          }
        : {
            assetId: params.tokenID,
            side: OrderSide.SELL,
            shares: params.size ?? 0,
            orderType: params.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK,
          });
      const outsideProtection = params.side === 'BUY'
        ? estimatedPrice > params.price
        : estimatedPrice < params.price;
      if (outsideProtection) {
        return {
          success: false,
          status: 'not_filled',
          code: 'PRICE_PROTECTION',
          error: 'Not filled. The executable SDK price moved outside your reviewed limit.',
          estimatedPrice,
        };
      }
    }
    if (!(await legacyAllowed(client, 'order', { signer, wallet }))) {
      return { success: false, status: 'failed', code: 'RECOVERY_REQUIRED', error: recoveryRequired };
    }
    const response = isMarket
      ? await client.placeMarketOrder(params.side === 'BUY'
        ? {
            assetId: params.tokenID,
            side: OrderSide.BUY,
            amount: params.amount ?? (params.size ?? 0) * params.price,
            maxPrice: estimatedPrice ?? params.price,
            maxSpend: params.maxSpend ?? params.amount,
            orderType: params.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK,
            builderCode: POLYMARKET_BUILDER_CODE,
          }
        : {
            assetId: params.tokenID,
            side: OrderSide.SELL,
            shares: params.size ?? 0,
            minPrice: estimatedPrice ?? params.price,
            orderType: params.orderType === 'FOK' ? OrderType.FOK : OrderType.FAK,
            builderCode: POLYMARKET_BUILDER_CODE,
          })
      : await client.placeLimitOrder({
          assetId: params.tokenID,
          side: params.side === 'BUY' ? OrderSide.BUY : OrderSide.SELL,
          size: params.size ?? 0,
          price: params.price,
          builderCode: POLYMARKET_BUILDER_CODE,
          ...(params.orderType === 'GTD' ? { expiration: params.expiration } : {}),
        });

    if (!response.ok) {
      // A venue cancellation at placement leaves no fills or resting order.
      if (response.code === OrderResponseErrorCode.CANCELED) {
        return {
          success: false,
          status: 'not_filled',
          code: response.code,
          error: 'Polymarket cancelled the order before it filled.',
          estimatedPrice,
        };
      }
      const normalized = normalizePolymarketError({ code: response.code, message: response.message });
      return {
        success: false,
        status: normalized.kind === 'liquidity' ? 'not_filled' : 'failed',
        code: normalized.code,
        error: normalized.message,
        estimatedPrice,
      };
    }

    const makingAmount = toNumber(response.makingAmount) ?? 0;
    const takingAmount = toNumber(response.takingAmount) ?? 0;
    let actualShares = params.side === 'BUY' ? takingAmount : makingAmount;
    let actualAmount = params.side === 'BUY' ? makingAmount : takingAmount;
    let executionPrice = actualShares > 0 ? actualAmount / actualShares : undefined;
    let datedOrder: OpenOrder | undefined;

    // For a GTD the SDK's placement status "matched" includes partial fills.
    // Keep the immediate amounts separate from the authoritative total size.
    if (params.orderType === 'GTD' || response.status !== 'matched') {
      try {
        const order = await client.fetchOrder({ orderId: response.orderId });
        if (params.orderType === 'GTD') {
          if (order.id === response.orderId && order.assetId === params.tokenID && order.side === params.side) {
            datedOrder = mapOpenOrder(order);
          }
        } else {
          actualShares = toNumber(order.originalSize) ?? 0;
          executionPrice = toNumber(order.price) ?? undefined;
          actualAmount = actualShares * (executionPrice ?? 0);
        }
      } catch {
        // The placement result remains authoritative; reconciliation will
        // fetch the order again after the upstream index catches up.
      }
    }

    const resultMeta = {
      ...(datedOrder ? { datedOrder } : {}),
      orderID: response.orderId,
      estimatedPrice,
      ...(executionPrice !== undefined ? { executionPrice } : {}),
      ...(actualShares > 0 ? { shares: actualShares, expectedPayout: actualShares } : {}),
      ...(actualAmount > 0 ? { amount: actualAmount } : {}),
      tradeIds: response.tradeIds,
    };
    if (isMarket && response.status === 'matched') {
      try {
        await client.waitForOrderFillSettlement(response);
      } catch (error) {
        const normalized = normalizePolymarketError(error, 'Order settlement failed.');
        if (normalized.kind === 'order_waiting') {
          return {
            success: true,
            ...resultMeta,
            status: 'submitted',
            userMessage: 'Order matched. Settlement is still processing.',
          };
        }
        throw error;
      }
    }
    const filled = params.orderType === 'GTD'
      ? datedOrder && Number(datedOrder.original_size) > 0 &&
        Number(datedOrder.size_matched) === Number(datedOrder.original_size)
      : response.status === 'matched';
    const status: PolymarketOperationStatus = filled ? 'filled' : 'waiting_to_match';
    return { success: true, ...resultMeta, status };
  } catch (error) {
    const normalized = normalizePolymarketError(error, 'Order failed.');
    return { success: false, status: 'failed', code: normalized.code, error: normalized.message };
  }
}

// --- CLOB Open Orders ---

export interface OpenOrder {
  id: string;
  status: string;
  market: string;
  asset_id: string;
  side: string;
  original_size: string;
  size_matched: string;
  price: string;
  outcome: string;
  created_at: number;
  order_type: string;
  /** Venue GTD timestamp in Unix seconds. Never a guessed cancellation. */
  expiration?: number;
  /** Presentation only. Never infer a release from stale or pending rows. */
  unverified?: boolean;
  cancelPending?: boolean;
  /** Distinct fills observed on this stream since the last REST snapshot. */
  streamFills?: ReadonlyMap<string, number>;
}

type SdkOpenOrder = Awaited<ReturnType<SecureClient['fetchOrder']>>;

function mapOpenOrder(order: SdkOpenOrder): OpenOrder {
  return {
    id: order.id,
    status: order.status,
    market: order.conditionId,
    asset_id: order.assetId,
    side: order.side,
    original_size: order.originalSize,
    size_matched: order.sizeMatched,
    price: order.price,
    outcome: order.outcome,
    created_at: Date.parse(order.createdAt),
    order_type: order.orderType,
    ...('expiresAt' in order && order.expiresAt && Number.isFinite(Date.parse(order.expiresAt))
      ? { expiration: Math.floor(Date.parse(order.expiresAt) / 1000) } : {}),
  };
}

async function listOrders(client: SecureClient, owner?: string): Promise<OpenOrder[]> {
  const orders: OpenOrder[] = [];
  let complete = false;
  for await (const page of client.listOpenOrders()) {
    if (page.limitReached) throw Error('Incomplete open orders');
    for (const row of page.items) {
      if (owner && row.makerAddress?.toLowerCase() !== owner) throw Error('Order account mismatch');
      orders.push(mapOpenOrder(row));
    }
    complete = page.hasMore === false;
  }
  if (!complete) throw Error('Incomplete open orders');
  return orders;
}

export async function fetchOpenOrders(client: SecureClient, includeUnverified = false): Promise<OrderSnapshot> {
  if (process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW !== '1') return listOrders(client);
  const rows = await reconciledOrders(client);
  if (rows.incomplete && !includeUnverified) throw Error('Open orders pending verification');
  return rows;
}

// A rollback can still require authoritative evidence for a prior cancel.
export async function reconciledOrders(client: SecureClient): Promise<OrderSnapshot> {
  const { readOrderSnapshot } = await import('./orderSource');
  return readOrderSnapshot(client, owner => listOrders(client, owner), id => fetchOpenOrder(client, id, true));
}

export async function fetchOpenOrder(client: SecureClient, orderId: string, verifyOwner = false): Promise<OpenOrder> {
  const typedOrderId = orderId as Parameters<SecureClient['fetchOrder']>[0]['orderId'];
  const preview = process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW === '1';
  const owner = (preview || verifyOwner) && client.account.wallet.toLowerCase();
  const row = await client.fetchOrder({ orderId: typedOrderId });
  if (row.id !== orderId || (owner && (row.makerAddress?.toLowerCase() !== owner ||
      client.account.wallet.toLowerCase() !== owner))) throw Error('Wrong order or wallet');
  return mapOpenOrder(row);
}

/** Keep the raw maker allocations. Neither a portfolio summary nor the
 * recent-trade shortcut carries enough detail to reconcile a single order. */
export async function fetchOrderEvidence(
  client: SecureClient, owner: OperationOwner, attempt: OperationAttempt, signal?: AbortSignal,
): Promise<OrderEvidence> {
  const { target, orderId } = attempt;
  const check = () => {
    if (signal?.aborted || client.account.wallet.toLowerCase() !== owner.wallet.toLowerCase() ||
        client.account.signer.toLowerCase() !== owner.signer.toLowerCase()) throw Error('Account changed');
  };
  check();
  if (!target || (attempt.kind !== 'buy' && attempt.kind !== 'sell') ||
      attempt.subject !== target.conditionId.toLowerCase() + ':' + target.assetId) throw Error('Invalid order reference');
  const trades: OrderEvidence['trades'] = [];
  if (!orderId) return { order: null, trades, complete: false };
  let orderFailed = false;
  const [order, complete] = await Promise.all([
    client.fetchOrder({ orderId: orderId as Parameters<SecureClient['fetchOrder']>[0]['orderId'] },
      { signal }).catch(() => { orderFailed = true; return null; }),
    (async () => {
      // A mint/merge maker leg can have a different asset from the parent trade.
      let complete = false;
      for await (const page of client.listAccountTrades({ market: target.conditionId }, { signal })) {
        check();
        for (const trade of page.items) {
          if (trade.takerOrderId === orderId || trade.makerOrders.some(m => m.orderId === orderId)) trades.push(trade);
        }
        if (page.limitReached) return false;
        complete = !page.hasMore;
      }
      return complete;
    })(),
  ]);
  check();
  if (orderFailed && !trades.length) throw Error('Could not verify order');
  return { order, trades, complete };
}

export async function cancelOrder(
  client: SecureClient,
  orderId: string,
  authorized?: () => boolean,
): Promise<{ ok: boolean; error?: string; rejected?: boolean } & PolymarketOperationMeta> {
  if (process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW !== '1' && !(await legacyAllowed(client, { cancel: orderId }))) {
    return { ok: false, status: 'failed', code: 'RECOVERY_REQUIRED', error: recoveryRequired };
  }
  if ((process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW === '1' || authorized) && !authorized?.()) {
    return { ok: false, status: 'failed', error: 'Review this order first.' };
  }
  try {
    const typedOrderId = orderId as Parameters<SecureClient['cancelOrder']>[0]['orderId'];
    const result = await client.cancelOrder({ orderId: typedOrderId });
    if (result.canceled.some((id) => id === orderId)) return { ok: true, status: 'cancelled' };
    const reason = Object.entries(result.notCanceled).find(([id]) => id === orderId)?.[1];
    return { ok: false, rejected: !!reason, status: reason ? 'failed' : 'cancel_requested',
      error: reason || 'Cancellation pending verification.' };
  } catch (error) {
    const normalized = normalizePolymarketError(error, 'Cancel failed.');
    return { ok: false, status: 'cancel_requested', code: normalized.code, error: normalized.message };
  }
}

// --- CLOB Balance ---

export interface ClobBalance {
  balance: number;
  allowance: number;
}

export async function fetchClobBalance(client: SecureClient): Promise<ClobBalance | null> {
  try {
    const assetType = 'COLLATERAL' as Parameters<typeof fetchBalanceAllowance>[1]['assetType'];
    const result = await fetchBalanceAllowance(client, { assetType });
    const allowanceValues = Object.values(result.allowances).map((value) => BigInt(value));
    const allowance = allowanceValues.length > 0
      ? allowanceValues.reduce((minimum, value) => value < minimum ? value : minimum)
      : 0n;
    return {
      balance: Number(BigInt(result.balance)) / 1e6,
      allowance: Number(allowance) / 1e6,
    };
  } catch {
    return null;
  }
}

// --- Deposit Status ---

export type DepositBridgeStatus =
  | 'DEPOSIT_DETECTED'
  | 'PROCESSING'
  | 'ORIGIN_TX_CONFIRMED'
  | 'SUBMITTED'
  | 'COMPLETED'
  | 'FAILED';

export interface DepositBridgeTransaction {
  fromChainId?: string;
  fromTokenAddress?: string;
  fromAmountBaseUnit?: string;
  toChainId?: string;
  toTokenAddress?: string;
  status?: DepositBridgeStatus;
  txHash?: string;
  createdTimeMs?: number;
}

export interface BridgeSupportedAsset {
  chainId: string;
  chainName: string;
  token: {
    name: string;
    symbol: string;
    address: string;
    decimals: number;
  };
  minCheckoutUsd: number;
}

export interface BridgeDepositAddresses {
  evm?: string;
  svm?: string;
  [key: string]: string | undefined;
}

export interface BridgeQuoteFeeBreakdown {
  appFeePercent: number | null;
  appFeeUsd: number | null;
  fillCostPercent: number | null;
  fillCostUsd: number | null;
  gasUsd: number | null;
  maxSlippage: number | null;
  minReceived: number | null;
  swapImpact: number | null;
  totalImpact: number | null;
  totalImpactUsd: number | null;
}

export interface BridgeQuote {
  quoteId: string;
  estCheckoutTimeMs: number;
  estInputUsd: number;
  estOutputUsd: number;
  estToTokenBaseUnit: string;
  estFeeBreakdown: BridgeQuoteFeeBreakdown;
}

export interface BridgeQuoteRequest {
  fromAmountBaseUnit: string;
  fromChainId: string;
  fromTokenAddress: string;
  recipientAddress: string;
  toChainId: string;
  toTokenAddress: string;
}

export const POLYGON_CHAIN_ID = '137';
export const SOLANA_CHAIN_ID = '1151111081099710';
export const POLYGON_USDC = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359';
export const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const POLYMARKET_PUSD = '0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb';
export { MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT } from './withdraw-impact';

async function bridgeJson(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetchWithTimeout(`${resolveApiBaseUrl()}${path}`, init);
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const detail = typeof data.error === 'string' ? data.error : `Bridge request failed (${response.status})`;
    throw Object.assign(new Error(detail), { status: response.status });
  }
  return data;
}

function mapBridgeAsset(value: unknown): BridgeSupportedAsset | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const token = row.token && typeof row.token === 'object'
    ? row.token as Record<string, unknown>
    : null;
  const minCheckoutUsd = toNumber(row.minCheckoutUsd);
  if (
    typeof row.chainId !== 'string'
    || typeof row.chainName !== 'string'
    || !token
    || typeof token.name !== 'string'
    || typeof token.symbol !== 'string'
    || typeof token.address !== 'string'
    || typeof token.decimals !== 'number'
    || minCheckoutUsd === null
  ) return null;
  return {
    chainId: row.chainId,
    chainName: row.chainName,
    token: {
      name: token.name,
      symbol: token.symbol,
      address: token.address,
      decimals: token.decimals,
    },
    minCheckoutUsd,
  };
}

export async function fetchBridgeSupportedAssets(): Promise<BridgeSupportedAsset[]> {
  const data = await bridgeJson('/clob/bridge/supported-assets');
  const rows = Array.isArray(data.supportedAssets) ? data.supportedAssets : [];
  return rows.map(mapBridgeAsset).filter((asset): asset is BridgeSupportedAsset => asset !== null);
}

/** Deliberately narrow product support: exact native USDC on Polygon/Solana. */
export function selectSupportedDepositAssets(assets: BridgeSupportedAsset[]): BridgeSupportedAsset[] {
  const accepted = new Map([
    [`${POLYGON_CHAIN_ID}:${POLYGON_USDC.toLowerCase()}`, 0],
    [`${SOLANA_CHAIN_ID}:${SOLANA_USDC_MINT.toLowerCase()}`, 1],
  ]);
  return assets
    .filter((asset) => accepted.has(`${asset.chainId}:${asset.token.address.toLowerCase()}`))
    .sort((a, b) => (
      accepted.get(`${a.chainId}:${a.token.address.toLowerCase()}`)!
      - accepted.get(`${b.chainId}:${b.token.address.toLowerCase()}`)!
    ));
}

export async function fetchDepositAddresses(walletAddress: string): Promise<BridgeDepositAddresses> {
  const data = await bridgeJson(`/clob/deposit/${encodeURIComponent(walletAddress)}`);
  const raw = data.address && typeof data.address === 'object'
    ? data.address as Record<string, unknown>
    : data;
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

function bridgeFeeNumber(raw: Record<string, unknown>, field: string): number | null {
  return toNumber(raw[field]);
}

export async function fetchBridgeQuote(request: BridgeQuoteRequest): Promise<BridgeQuote> {
  const data = await bridgeJson('/clob/bridge/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const fees = data.estFeeBreakdown && typeof data.estFeeBreakdown === 'object'
    ? data.estFeeBreakdown as Record<string, unknown>
    : {};
  const quoteId = typeof data.quoteId === 'string' ? data.quoteId : null;
  const estCheckoutTimeMs = toNumber(data.estCheckoutTimeMs);
  const estInputUsd = toNumber(data.estInputUsd);
  const estOutputUsd = toNumber(data.estOutputUsd);
  const estToTokenBaseUnit = typeof data.estToTokenBaseUnit === 'string'
    ? data.estToTokenBaseUnit
    : null;
  if (!quoteId || estCheckoutTimeMs === null || estInputUsd === null || estOutputUsd === null || !estToTokenBaseUnit) {
    throw new Error('Bridge returned an incomplete quote. Try again.');
  }
  return {
    quoteId,
    estCheckoutTimeMs,
    estInputUsd,
    estOutputUsd,
    estToTokenBaseUnit,
    estFeeBreakdown: {
      appFeePercent: bridgeFeeNumber(fees, 'appFeePercent'),
      appFeeUsd: bridgeFeeNumber(fees, 'appFeeUsd'),
      fillCostPercent: bridgeFeeNumber(fees, 'fillCostPercent'),
      fillCostUsd: bridgeFeeNumber(fees, 'fillCostUsd'),
      gasUsd: bridgeFeeNumber(fees, 'gasUsd'),
      maxSlippage: bridgeFeeNumber(fees, 'maxSlippage'),
      minReceived: bridgeFeeNumber(fees, 'minReceived'),
      swapImpact: bridgeFeeNumber(fees, 'swapImpact'),
      totalImpact: bridgeFeeNumber(fees, 'totalImpact'),
      totalImpactUsd: bridgeFeeNumber(fees, 'totalImpactUsd'),
    },
  };
}

export function decimalAmountToBaseUnits(amount: number, decimals: number): string {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(decimals) || decimals < 0) {
    throw new Error('Invalid token amount.');
  }
  const fixed = amount.toFixed(decimals);
  const [whole, fraction = ''] = fixed.split('.');
  return `${whole}${fraction.padEnd(decimals, '0')}`.replace(/^0+(?=\d)/u, '');
}

export async function fetchDepositStatus(
  depositAddress: string, strict = false, recentPage?: (truncated: boolean) => void,
): Promise<DepositBridgeTransaction[]> {
  const baseUrl = resolveApiBaseUrl();
  const response = await fetchWithTimeout(`${baseUrl}/clob/deposit-status/${encodeURIComponent(depositAddress)}`);
  if (strict && !response.ok) throw Error('Bridge status unavailable');
  if (!response.ok) return [];
  const data = await response.json() as Record<string, unknown>;
  // The bridge omits timestamps while detecting a deposit and supplies a
  // transaction hash on completion only. A cursor must be present, even null.
  const truncated = typeof data.nextCursor === 'string' && !!data.nextCursor.trim();
  if (strict && (!Array.isArray(data.transactions) || (data.nextCursor !== null && !(truncated && recentPage)) ||
      data.hasMore || data.partial ||
      data.transactions.some(row => !row || typeof row !== 'object' ||
        !['DEPOSIT_DETECTED', 'PROCESSING', 'ORIGIN_TX_CONFIRMED', 'SUBMITTED', 'COMPLETED', 'FAILED'].includes(row.status) ||
        ![row.fromChainId, row.fromTokenAddress, row.toChainId, row.toTokenAddress]
          .every(value => typeof value === 'string' && value.trim()) ||
        (row.status === 'COMPLETED' && (typeof row.txHash !== 'string' || !row.txHash.trim())) ||
        typeof row.fromAmountBaseUnit !== 'string' || !/^\d+$/.test(row.fromAmountBaseUnit) ||
        (!(row.status === 'DEPOSIT_DETECTED' && row.createdTimeMs == null) &&
          (!Number.isSafeInteger(row.createdTimeMs) || row.createdTimeMs <= 0))))) {
    throw Error('Incomplete bridge status');
  }
  recentPage?.(truncated);
  return Array.isArray(data.transactions)
    ? data.transactions.filter((entry): entry is DepositBridgeTransaction => !!entry && typeof entry === 'object')
    : [];
}

// --- Account data (authoritative SecureClient account.wallet) ---

export interface PortfolioPosition {
  proxyWallet: string;
  /** Token ID — used as tokenID for sell orders */
  asset: string;
  conditionId: string;
  size: number;
  avgPrice: number;
  currentValue: number;
  cashPnl: number;
  percentPnl: number;
  curPrice: number;
  title: string;
  slug: string;
  eventSlug: string;
  outcome: string;
  outcomeIndex: number;
  icon: string | null;
  endDate: string | null;
  /** Whether this market uses the neg-risk exchange contract */
  negativeRisk: boolean;
}

export interface ClosedPortfolioPosition {
  proxyWallet: string;
  asset: string;
  conditionId: string;
  avgPrice: number;
  totalBought: number;
  realizedPnl: number;
  curPrice: number;
  timestamp: number;
  title: string;
  slug: string;
  icon: string | null;
  eventSlug: string;
  outcome: string;
  outcomeIndex: number;
  oppositeOutcome: string;
  oppositeAsset: string;
  endDate: string | null;
}

export interface PortfolioData {
  address: string;
  portfolioValue: number | null;
  positions: PortfolioPosition[];
  /** Open-only list for Wallet. Legacy positions includes settled outcomes. */
  openOutcomes?: PortfolioPosition[];
  /** SDK-eligible holdings below the legacy summary display threshold. */
  settlementPositions?: PortfolioPosition[];
  redeemablePositions: PortfolioPosition[];
  closedPositions: ClosedPortfolioPosition[];
  activity: ActivityItem[];
  recentTrades: RecentAccountTrade[];
  profile: {
    name: string | null;
    bio: string | null;
    profileImage: string | null;
    xUsername: string | null;
  } | null;
  summary: {
    openPositions: number;
    /** Present on snapshots with separately verified live and settled lists. */
    openValue?: number;
    collectibleCount?: number;
    totalPnl: number;
    cashOutNow?: number;
    readyToCollect?: number;
    activePickCount?: number;
    /**
     * Held-position totals cover all pages up to a 20-page ceiling per status
     * (open, redeemable); readyToCollect sums every walked redeemable page.
     * When the ceiling is hit, the totals and totalPositionCount are lower
     * bounds and totalsPartial is true.
     */
    totalsPartial: boolean;
    totalPositionCount: number;
    closedPickCount?: number;
    activityCount?: number;
    hasActivity?: boolean;
    hasAnyPicks?: boolean;
    totalCollected?: number;
    totalRealizedPnl?: number;
  };
}

export interface ActivityItem {
  timestamp: number;
  type: string;
  side: string;
  size: number;
  usdcSize: number;
  price: number;
  asset?: string;
  conditionId?: string;
  eventSlug?: string;
  outcomeIndex?: number;
  title: string;
  slug: string;
  outcome: string;
}

export interface RecentAccountTrade {
  id: string;
  conditionId: string;
  tokenId: string;
  takerOrderId: string;
  makerOrderIds: string[];
  side: string;
  price: number;
  size: number;
  status: string;
  matchedAt: number;
}

export async function fetchRecentAccountTrades(client: SecureClient): Promise<RecentAccountTrade[]> {
  const page = await client.listAccountTrades().firstPage();
  return page.items.map((trade) => ({
    id: trade.id,
    conditionId: trade.conditionId,
    tokenId: trade.assetId,
    takerOrderId: trade.takerOrderId,
    makerOrderIds: trade.makerOrders.map((order) => order.orderId),
    side: trade.side,
    price: numberOrZero(trade.price),
    size: numberOrZero(trade.size),
    status: trade.status,
    matchedAt: Date.parse(trade.matchedAt),
  }));
}

async function collectSdkPages<T>(
  paginator: AsyncIterable<{ items: T[]; hasMore: boolean }>,
  cap = Number.POSITIVE_INFINITY,
): Promise<T[]> {
  const items: T[] = [];
  for await (const page of paginator) {
    items.push(...page.items);
    // Stop pulling pages once the cap is reached so we do not over-fetch.
    if (items.length >= cap) break;
  }
  return items.slice(0, cap);
}

// Data API v2 caps per wallet: redeemable 50, closed 50, activity 500 (issue #426).
// HELD_POSITIONS_CAP applies to the merged, deduped OPEN + REDEEMABLE
// held-position list (`positions`), not to open rows only (issue #445).
const HELD_POSITIONS_CAP = 100;
const REDEEMABLE_POSITIONS_CAP = 50;
const CLOSED_POSITIONS_CAP = 50;
const ACTIVITY_CAP = 500;

/** SDK activity timestamps are epoch milliseconds. App DTOs keep seconds. */
function epochMsToSeconds(ms: number): number {
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

function numberOrZero(value: unknown): number {
  return toNumber(value) ?? 0;
}

function mapSdkClosedPosition(value: Position): ClosedPortfolioPosition {
  return {
    proxyWallet: value.wallet,
    asset: value.assetId,
    conditionId: value.conditionId,
    avgPrice: numberOrZero(value.avgPrice),
    totalBought: numberOrZero(value.totalSize),
    realizedPnl: numberOrZero(value.realizedPnl),
    curPrice: numberOrZero(value.currentPrice),
    timestamp: value.lastEventAt !== undefined ? epochMsToSeconds(value.lastEventAt) : 0,
    title: value.title ?? '',
    slug: value.slug ?? '',
    icon: value.icon ?? null,
    eventSlug: value.eventSlug ?? '',
    outcome: value.outcome ?? '',
    outcomeIndex: numberOrZero(value.outcomeIndex),
    oppositeOutcome: value.oppositeOutcome ?? '',
    oppositeAsset: value.oppositeAssetId ?? '',
    endDate: value.endDate ?? null,
  };
}

function mapSdkActivity(value: Activity): ActivityItem {
  if (value.type === 'TRADE' && value.isCombo === false) {
    return {
      timestamp: epochMsToSeconds(value.timestamp),
      type: value.type,
      side: value.side,
      size: numberOrZero(value.shares),
      usdcSize: numberOrZero(value.amount),
      price: numberOrZero(value.price),
      asset: value.assetId,
      conditionId: value.conditionId,
      eventSlug: value.eventSlug,
      outcomeIndex: value.outcomeIndex,
      title: value.title,
      slug: value.slug,
      outcome: value.outcome,
    };
  }
  // Unknown activity types are opaque in the SDK. Preserve their name for
  // history and allow combo rows to omit market labels.
  return {
    timestamp: epochMsToSeconds(value.timestamp),
    type: String(value.type),
    side: '',
    size: 0,
    usdcSize: numberOrZero('amount' in value ? value.amount : 0),
    price: 0,
    asset: undefined,
    conditionId: 'conditionId' in value ? value.conditionId : undefined,
    eventSlug: 'eventSlug' in value ? value.eventSlug : undefined,
    outcomeIndex: undefined,
    title: 'title' in value ? value.title ?? 'Account activity' : 'Account activity',
    slug: 'slug' in value ? value.slug ?? '' : '',
    outcome: '',
  };
}

export async function fetchActivity(client: SecureClient): Promise<ActivityItem[]> {
  const activities = await collectSdkPages(client.listActivity(), ACTIVITY_CAP);
  return activities.map(mapSdkActivity);
}

// Profile History consumes SDK rows. The legacy DTO above intentionally drops
// transaction IDs, maker allocations and sub-second execution times.
export type HistoryCursor = NonNullable<Parameters<ReturnType<SecureClient['listActivity']>['from']>[0]>;
export type HistoryTrade = Awaited<ReturnType<ReturnType<SecureClient['listAccountTrades']>['firstPage']>>['items'][number];

async function historyPage<T>(client: SecureClient, owner: OperationOwner, signal: AbortSignal | undefined,
  read: () => Promise<{ items: T[]; hasMore: boolean; nextCursor?: HistoryCursor; limitReached?: boolean }>,
  owned: (row: T) => boolean) {
  const check = () => {
    if (signal?.aborted || client.account.wallet.toLowerCase() !== owner.wallet.toLowerCase() ||
      client.account.signer.toLowerCase() !== owner.signer.toLowerCase()) throw Error('Account changed');
  };
  check();
  const page = await read();
  check();
  if (!page.items.every(owned)) throw Error('Could not verify activity owner');
  return page;
}

export function fetchHistoryActivityPage(client: SecureClient, owner: OperationOwner, cursor?: HistoryCursor,
  signal?: AbortSignal, redemptionCondition?: string) {
  return historyPage<Activity>(client, owner, signal, () => {
    const listing = client.listActivity({ window: 'full', pageSize: 100,
      ...(redemptionCondition && { conditionId: redemptionCondition, type: [ActivityType.REDEEM] }) }, { signal });
    return (cursor ? listing.from(cursor) : listing).firstPage();
  }, row => row.wallet.toLowerCase() === owner.wallet.toLowerCase());
}

export function fetchHistoryTradesPage(client: SecureClient, owner: OperationOwner, cursor?: HistoryCursor, signal?: AbortSignal) {
  const mine = (row: { makerAddress: string }) => row.makerAddress.toLowerCase() === owner.wallet.toLowerCase();
  return historyPage<HistoryTrade>(client, owner, signal, () => {
    const listing = client.listAccountTrades({}, { signal });
    return (cursor ? listing.from(cursor) : listing).firstPage();
  }, trade => trade.traderSide === 'TAKER' ? mine(trade) :
    trade.traderSide === 'MAKER' && trade.makerOrders.some(mine));
}

export function fetchHistoryClosedPage(client: SecureClient, owner: OperationOwner, cursor?: HistoryCursor, signal?: AbortSignal) {
  return historyPage<Position>(client, owner, signal, () => {
    const listing = client.listPositions({ status: PositionStatus.Closed, pageSize: 50 }, { signal });
    return (cursor ? listing.from(cursor) : listing).firstPage();
  }, row => row.wallet.toLowerCase() === owner.wallet.toLowerCase() && row.status === 'CLOSED');
}

// The SDK's OPEN filter is inclusive. The row, not the page, identifies a
// winner. Reject inconsistent reads before the legacy mapper can turn a
// missing number into zero or a duplicate can hide a conflicting row.
function verifiedHoldings(wallet: string, open: Position[], redeemable: Position[]) {
  const byAsset = new Map<string, Position>();
  const invalid = () => new Error('Could not verify Polymarket positions');
  const decimal = (value: unknown) =>
    typeof value === 'string' && /^-?(?:\d+\.?\d*|\.\d+)$/.test(value) && Number.isFinite(Number(value));
  const price = (value: unknown) => decimal(value) && Number(value) >= 0 && Number(value) <= 1;
  function include(row: Position, winnersOnly: boolean) {
    const settled = row.status === PositionStatus.Redeemable && row.redeemable === true;
    const live = row.status === PositionStatus.Open && row.redeemable === false;
    if ((!settled && (!live || winnersOnly)) ||
      !wallet || row.wallet?.toLowerCase() !== wallet.toLowerCase() ||
      !row.assetId?.trim() || !row.conditionId?.trim() ||
      !decimal(row.currentSize) || Number(row.currentSize) <= 0 ||
      !decimal(row.currentValue) || Number(row.currentValue) < 0 ||
      !price(row.currentPrice) || !price(row.avgPrice) ||
      !decimal(row.unrealizedPnl) || !decimal(row.percentPnl)) throw invalid();

    const previous = byAsset.get(row.assetId);
    if (!previous) {
      byAsset.set(row.assetId, row);
      return;
    }
    if (previous.conditionId !== row.conditionId || previous.status !== row.status ||
      previous.negativeRisk !== row.negativeRisk ||
      (previous.outcome != null && row.outcome != null && previous.outcome !== row.outcome) ||
      (previous.outcomeIndex != null && row.outcomeIndex != null && previous.outcomeIndex !== row.outcomeIndex) ||
      Number(previous.currentSize) !== Number(row.currentSize) ||
      Number(previous.currentPrice) !== Number(row.currentPrice) ||
      Number(previous.avgPrice) !== Number(row.avgPrice) ||
      Number(previous.currentValue) !== Number(row.currentValue) ||
      Number(previous.unrealizedPnl) !== Number(row.unrealizedPnl) ||
      Number(previous.percentPnl) !== Number(row.percentPnl)) throw invalid();
    // Metadata is optional on either walk. Retain it for display and for
    // comparing later copies, even when the first page omitted the outcome.
    byAsset.set(row.assetId, {
      ...previous,
      title: previous.title ?? row.title,
      slug: previous.slug ?? row.slug,
      eventSlug: previous.eventSlug ?? row.eventSlug,
      outcome: previous.outcome ?? row.outcome,
      outcomeIndex: previous.outcomeIndex ?? row.outcomeIndex,
    });
  }
  open.forEach(row => include(row, false));
  redeemable.forEach(row => include(row, true));

  const held: PortfolioPosition[] = [];
  const live: PortfolioPosition[] = [];
  const winners: PortfolioPosition[] = [];
  const settlementPositions: PortfolioPosition[] = [];
  for (const row of byAsset.values()) {
    const position = mapSdkPosition(row);
    held.push(position);
    if (row.status === PositionStatus.Open) live.push(position);
    else if (position.currentValue >= 0.01) winners.push(position);
    else settlementPositions.push(position);
  }
  return { held, live, winners, settlementPositions };
}

export async function fetchPortfolio(client: SecureClient): Promise<PortfolioData> {
  const wallet = client.account.wallet;
  const [openPage, redeemablePage, sdkClosed, value, activities, profile, recentTrades] = await Promise.all([
    walkAllPages(client.listPositions({ status: PositionStatus.Open })),
    walkAllPages(client.listPositions({ status: PositionStatus.Redeemable })),
    collectSdkPages(client.listPositions({ status: PositionStatus.Closed }), CLOSED_POSITIONS_CAP),
    client.fetchPortfolioValue(),
    collectSdkPages(client.listActivity(), ACTIVITY_CAP),
    client.fetchPublicProfile({ address: client.account.wallet }),
    fetchRecentAccountTrades(client),
  ]);
  if (client.account.wallet !== wallet) throw new Error('Polymarket account changed');
  const { held, live, winners, settlementPositions } = verifiedHoldings(wallet, openPage.items, redeemablePage.items);
  const positions = held.slice(0, HELD_POSITIONS_CAP);
  const openOutcomes = live.slice(0, HELD_POSITIONS_CAP);
  const redeemablePositions = winners.slice(0, REDEEMABLE_POSITIONS_CAP);
  const closedPositions = sdkClosed.map(mapSdkClosedPosition);
  const activity = activities.map(mapSdkActivity);
  // Old v1 summary formulas, applied to the deduped held-position union.
  const heldSummary = summarizeHeldPositions(held, openPage.partial || redeemablePage.partial);
  // Summed over every walked redeemable page, not just the first 50 rows kept
  // in redeemablePositions; rows below $0.01 are excluded either way (#445).
  const readyToCollect = sumReadyToCollect(winners);
  const totalRealizedPnl = closedPositions.reduce((sum, position) => sum + position.realizedPnl, 0);
  const totalCollected = activity
    .filter((entry) => entry.type === 'REDEEM')
    .reduce((sum, entry) => sum + entry.usdcSize, 0);

  return {
    address: client.account.wallet,
    portfolioValue: toNumber(value.value),
    positions,
    openOutcomes,
    ...(settlementPositions.length > 0 && { settlementPositions: settlementPositions.slice(0, REDEEMABLE_POSITIONS_CAP) }),
    redeemablePositions,
    closedPositions,
    activity,
    recentTrades,
    profile: profile ? {
      name: profile.name ?? profile.pseudonym ?? null,
      bio: profile.bio ?? null,
      profileImage: profile.profileImage ?? null,
      xUsername: profile.xUsername ?? null,
    } : null,
    summary: {
      openPositions: live.length,
      openValue: live.reduce((sum, position) => sum + position.currentValue, 0),
      collectibleCount: winners.length,
      totalPnl: heldSummary.totalPnl,
      cashOutNow: heldSummary.cashOutNow,
      readyToCollect,
      activePickCount: heldSummary.activePickCount,
      totalsPartial: heldSummary.totalsPartial,
      totalPositionCount: heldSummary.totalPositionCount,
      closedPickCount: closedPositions.length,
      activityCount: activity.length,
      hasActivity: activity.length > 0,
      hasAnyPicks: held.length + closedPositions.length > 0,
      totalCollected,
      totalRealizedPnl,
    },
  };
}

export async function fetchMarketPositions(client: SecureClient, slug: string): Promise<PortfolioPosition[]> {
  const positions = await collectSdkPages(client.listPositions());
  return positions.map(mapSdkPosition).filter((position) => (
    position.slug === slug || position.eventSlug === slug
  ));
}

// --- Withdraw ---

export interface WithdrawParams {
  amount: number;
  solanaAddress: string;
}

export interface PreparedWithdrawal {
  amount: number;
  solanaAddress: string;
  bridgeAddress: string;
  asset: BridgeSupportedAsset;
  quote: BridgeQuote;
}

export interface WithdrawalTransferStatus {
  state: string;
  transactionId: string;
  transactionHash: string | null;
  errorMessage: string | null;
}

function bridgeAddressFromPayload(data: Record<string, unknown>): string | null {
  const address = data.address;
  if (address && typeof address === 'object') {
    const evm = (address as Record<string, unknown>).evm;
    if (typeof evm === 'string') return evm;
  }
  if (typeof data.depositAddress === 'string') return data.depositAddress;
  if (typeof address === 'string') return address;
  return null;
}

async function fetchExpectedWithdrawBridgeAddress(
  client: SecureClient,
  params: WithdrawParams,
  destinationAsset: BridgeSupportedAsset,
): Promise<string> {
  const response = await fetchWithTimeout(`${resolveApiBaseUrl()}/clob/bridge/withdraw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address: client.account.wallet,
      toChainId: destinationAsset.chainId,
      toTokenAddress: destinationAsset.token.address,
      recipientAddr: params.solanaAddress,
    }),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  const bridgeAddress = bridgeAddressFromPayload(data);
  if (!response.ok || !bridgeAddress || !/^0x[0-9a-fA-F]{40}$/u.test(bridgeAddress)) {
    throw new Error('Could not verify withdrawal route. Try again.');
  }
  return bridgeAddress;
}

export async function fetchWithdrawalQuote(
  amount: number,
  solanaAddress: string,
): Promise<{ asset: BridgeSupportedAsset; quote: BridgeQuote }> {
  const assets = selectSupportedDepositAssets(await fetchBridgeSupportedAssets());
  const asset = assets.find((entry) => entry.chainId === SOLANA_CHAIN_ID);
  if (!asset) throw new Error('Solana USDC withdrawals are unavailable right now.');
  if (!Number.isFinite(amount) || amount < asset.minCheckoutUsd) {
    throw new Error(`Minimum withdrawal is $${asset.minCheckoutUsd.toFixed(2)} USDC.`);
  }
  const quote = await fetchBridgeQuote({
    fromAmountBaseUnit: decimalAmountToBaseUnits(amount, 6),
    fromChainId: POLYGON_CHAIN_ID,
    fromTokenAddress: POLYMARKET_PUSD,
    recipientAddress: solanaAddress,
    toChainId: asset.chainId,
    toTokenAddress: asset.token.address,
  });
  // The documented <10bp offramp rule applies to the pUSD -> native USDC
  // swap, not total bridge cost (which also includes fixed fill/gas costs).
  // On small amounts the percent alone misleads, so withdraw-impact.ts also
  // looks at the dollar cost.
  const impact = quote.estFeeBreakdown.swapImpact;
  if (impact === null) throw new Error('Bridge quote did not include swap impact.');
  const refusal = withdrawalImpactError(impact, amount);
  if (refusal) throw new Error(refusal);
  return { asset, quote };
}

export async function preparePolymarketWithdrawal(
  client: SecureClient,
  params: WithdrawParams,
): Promise<PreparedWithdrawal> {
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    throw new Error('Enter a valid withdrawal amount.');
  }
  // Legacy Settings can open a withdrawal without going through Wallet Move.
  // Stop before creating its separate submission-tracking record.
  if (process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW !== '1' && !(await legacyAllowed(client, 'withdraw'))) {
    throw Error(recoveryRequired);
  }
  // Re-quote at submission time. The modal's quote is only for review.
  const { asset, quote } = await fetchWithdrawalQuote(params.amount, params.solanaAddress);
  const bridgeAddress = await fetchExpectedWithdrawBridgeAddress(client, params, asset);
  return { ...params, bridgeAddress, asset, quote };
}

/** Submit without waiting so the caller can durably save the handle first. */
export async function submitPreparedWithdrawal(
  client: SecureClient,
  prepared: PreparedWithdrawal,
): Promise<TransactionHandle> {
  if (process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW !== '1' && !(await legacyAllowed(client, 'withdraw'))) {
    throw Error(recoveryRequired);
  }
  return client.transferErc20({
    tokenAddress: POLYMARKET_PUSD,
    recipientAddress: prepared.bridgeAddress,
    amount: BigInt(decimalAmountToBaseUnits(prepared.amount, 6)),
    metadata: `Withdraw pUSD to Solana ${prepared.solanaAddress}`,
  });
}

export async function fetchWithdrawalTransferStatus(
  client: SecureClient,
  transactionId: string,
): Promise<WithdrawalTransferStatus> {
  const transaction = await fetchTransaction(client, { transactionId });
  return {
    state: transaction.state,
    transactionId: transaction.transactionId,
    transactionHash: transaction.transactionHash,
    errorMessage: transaction.errorMsg,
  };
}

// --- Redeem ---

export interface RedeemResult extends PolymarketOperationMeta {
  ok: boolean;
  txHash?: string | null;
  error?: string;
}

export interface RedeemPositionInput {
  conditionId: string;
  marketId?: string;
  positionId?: string;
}

export async function redeemPosition(
  client: SecureClient,
  position: RedeemPositionInput,
): Promise<RedeemResult> {
  try {
    if (process.env.EXPO_PUBLIC_POLYMARKET_PREVIEW === '1' ||
        !(await legacyAllowed(client, { claim: position.conditionId }))) {
      return { ok: false, status: 'failed', code: 'RECOVERY_REQUIRED', error: recoveryRequired };
    }
    const handle = await client.redeemPositions(
      position.positionId
        ? { positionId: position.positionId }
        : position.marketId
          ? { marketId: position.marketId }
          : { conditionId: position.conditionId },
    );
    const outcome = await handle.wait();
    return {
      ok: true,
      txHash: outcome.transactionHash,
      status: 'completed',
      userMessage: 'Position redeemed.',
    };
  } catch (error) {
    const normalized = normalizePolymarketError(error, 'Redeem failed.');
    return { ok: false, status: 'failed', code: normalized.code, error: normalized.message };
  }
}
