import * as sdk from '@polymarket/client';
import { fetchBalanceAllowance, fetchTransaction } from '@polymarket/client/actions';
import { fetchWithTimeout } from '@/lib/api';
import { resolvePolygonRpcUrl } from '@/lib/rpc';
import { projectAccountOverview, sharesAvailable } from './accountOverview';
import { activityKey, evidenceDecimal, redeemEvidence, type RedeemEvidence } from './activityTimeline';
import { contractRules, readResolution, settlement } from './catalog/marketRules';
import { reviewClaim, type ClaimAccount, type ClaimControl, type ClaimPick } from './claimRecovery';
import { matchesOwner } from './operationRecovery';
import { fetchClobBalance, fetchHistoryActivityPage, fetchOpenOrders, fetchPortfolio, type HistoryCursor } from './polymarket.api';
import { verifyMarket } from './position/readExposure';
import { permissionContracts as contracts } from './tradePermissions';

// Like the approval reads, use SDK contract addresses and encoders with
// MyBoon's Polygon endpoint. These helpers lack declarations in SDK 0.24.
type Call = { data: string; to: string };
const calls = sdk as typeof sdk & {
  erc1155BalanceOfCall(token: string, wallet: string, id: string): Call;
  erc20BalanceOfCall(token: string, wallet: string): Call;
};
function invalid(): never { throw Error('Could not verify settlement'); }

async function polygon(method: string, params: unknown[]) {
  const response = await fetchWithTimeout(resolvePolygonRpcUrl(), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!response.ok) invalid();
  const body = await response.json();
  if (body?.error || body?.id !== 1 || body?.result === undefined) invalid();
  return body.result;
}

async function balance(call: Call, block = 'latest') {
  const raw = await polygon('eth_call', [call, block]);
  if (typeof raw !== 'string' || !/^0x[a-f\d]{64}$/i.test(raw)) invalid();
  return BigInt(raw);
}

const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const word = /^0x[a-f\d]{64}$/i;
const height = /^0x[1-9a-f][a-f\d]*$/i;

// A rise in CLOB cash alone might be another deposit. Require a successful
// receipt paying pUSD into this wallet in this exact redemption transaction.
export function claimReceipt(raw: unknown, hash: string, wallet: string) {
  if (raw == null) return null;
  const receipt = raw as { transactionHash?: string; status?: string; blockNumber?: string;
    logs?: { address: string; topics: string[]; data: string; removed?: boolean; transactionHash?: string }[] };
  if (!word.test(hash) || receipt.transactionHash?.toLowerCase() !== hash.toLowerCase() ||
    !/^0x[a-f\d]{40}$/i.test(wallet)) invalid();
  const block = receipt.blockNumber;
  if (!block || !height.test(block)) invalid();
  if (receipt.status === '0x0') return { success: false, paid: 0n, block };
  if (receipt.status !== '0x1' || !Array.isArray(receipt.logs)) invalid();
  const recipient = '0x' + wallet.slice(2).toLowerCase().padStart(64, '0');
  let paid = 0n;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== contracts.collateralToken.toLowerCase() ||
        log.topics[0]?.toLowerCase() !== transfer) continue;
    if (log.removed || log.transactionHash?.toLowerCase() !== hash.toLowerCase() ||
        log.topics.length !== 3 || !log.topics.every(topic => word.test(topic)) || !word.test(log.data)) invalid();
    if (log.topics[2].toLowerCase() === recipient) paid += BigInt(log.data);
    if (log.topics[1].toLowerCase() === recipient) paid -= BigInt(log.data);
  }
  return { success: true, paid, block };
}

export function claimReads({ client, owner }: ClaimAccount, pick: ClaimPick, signal?: AbortSignal): ClaimControl {
  const { wallet } = owner;
  const condition = pick.conditionId.toLowerCase();
  const check = () => {
    if (signal?.aborted || !matchesOwner(client, owner) || !word.test(condition) ||
      pick.proxyWallet.toLowerCase() !== wallet.toLowerCase()) invalid();
  };
  const holdings = async () => {
    // OPEN alone can omit the losing token that CTF will also consume.
    const pages = await Promise.all([sdk.PositionStatus.Redeemable, sdk.PositionStatus.RedeemableLost].map(status =>
      client.listPositions({ conditionId: condition, status, filterType: sdk.PositionFilterType.Tokens,
        filterAmount: 0, includeArchived: true, pageSize: 100 }, { signal }).firstPage()));
    check();
    if (pages.some(p => p.hasMore || p.limitReached)) invalid();
    return pages.flatMap(p => p.items);
  };
  return {
    async review() {
      check();
      const checked = Date.now();
      const selected = await verifyMarket({ conditionId: condition, heldAsset: pick.asset }, signal ?? new AbortController().signal);
      check();
      if (!selected) invalid();
      const { line, direct, event, root, link: target } = selected;
      const embedded = contractRules(line, event, root);
      const other = contractRules(direct, event, root);
      const rules = { ...embedded, questionId: embedded.questionId ?? other.questionId,
        uma: other.uma === 'disputed' ? other.uma : embedded.uma };
      if (rules.key !== other.key || (rules.questionId && other.questionId &&
        rules.questionId.toLowerCase() !== other.questionId.toLowerCase())) invalid();
      const resolution = await readResolution(rules, signal ?? new AbortController().signal);
      const negRisk = target.version === 'v1' && !!direct.state.negRisk;
      const input = { rules, target, owner, checked, resolution, negRisk, walletType: client.account.walletType };
      if (!settlement(rules, resolution).payouts) return reviewClaim({ ...input, balances: [], rows: [], orders: [] });
      if (!line.state.closed || !direct.state.closed || line.state.acceptingOrders || direct.state.acceptingOrders ||
          (target.version === 'v1' && (typeof direct.state.negRisk !== 'boolean' || line.state.negRisk !== negRisk))) invalid();
      const contract = target.version === 'v2' ? contracts.positionManager :
        negRisk ? contracts.negRiskAdapter : contracts.conditionalTokens;
      check();
      const orders = await fetchOpenOrders(client);
      check();
      const [rows, balances] = await Promise.all([holdings(),
        Promise.all(rules.ids.map(id => balance(calls.erc1155BalanceOfCall(contract, wallet, id!))))]);
      check();
      return reviewClaim({ ...input, rows, balances, orders });
    },
    async availableCash() {
      check();
      const orders = await fetchOpenOrders(client);
      check();
      const [portfolio, cash] = await Promise.all([fetchPortfolio(client), fetchClobBalance(client)]);
      check();
      if (!cash || portfolio.address.toLowerCase() !== wallet.toLowerCase() || orders.incomplete ||
          orders.current?.() === false) return null;
      const account = projectAccountOverview({ wallet, portfolio, cashBalance: cash.balance, openOrders: orders, fresh: true });
      const free = account.spendableCash;
      if (free == null || !Number.isFinite(free) || free < 0) return null;
      return evidenceDecimal(free.toFixed(6));
    },
    submit() {
      check();
      return client.redeemPositions({ conditionId: condition });
    },
    transaction(transactionId) {
      check();
      return fetchTransaction(client, { transactionId });
    },
    async receipt(hash) {
      check();
      return claimReceipt(await polygon('eth_getTransactionReceipt', [hash]), hash, wallet);
    },
    async redemptions(hash, expected) {
      check();
      if (expected !== condition) invalid();
      let cursor: HistoryCursor | undefined;
      const evidence = new Map<string, RedeemEvidence>();
      const seen = new Set<HistoryCursor>();
      do {
        const page = await fetchHistoryActivityPage(client, owner, cursor, signal, condition);
        check();
        for (const a of page.items) {
          if (a.type !== 'REDEEM' || a.transactionHash.toLowerCase() !== hash.toLowerCase() ||
            a.conditionId.toLowerCase() !== condition) continue;
          const row = redeemEvidence(a, wallet);
          if (!row) invalid();
          const key = activityKey(a);
          const prior = evidence.get(key);
          if (prior && (prior.timestamp !== row.timestamp || evidenceDecimal(prior.amount) !== evidenceDecimal(row.amount))) invalid();
          evidence.set(key, row);
        }
        if (page.limitReached || (page.hasMore && (!page.nextCursor || seen.has(page.nextCursor)))) invalid();
        cursor = page.hasMore ? page.nextCursor : undefined;
        if (cursor) seen.add(cursor);
      } while (cursor);
      return [...evidence.values()];
    },
    async reflected(block) {
      check();
      const orders = await fetchOpenOrders(client);
      check();
      // The proxy may select a different node. Pin the balance call to a
      // block at least as new as the receipt so two old reads cannot agree.
      const head = await polygon('eth_blockNumber', []);
      if (typeof head !== 'string' || !height.test(head) || BigInt(head) < BigInt(block)) return false;
      check();
      const [cash, onChain, remaining] = await Promise.all([
        fetchBalanceAllowance(client, { assetType: sdk.AssetType.COLLATERAL }),
        balance(calls.erc20BalanceOfCall(contracts.collateralToken, wallet), head), holdings(),
      ]);
      check();
      return !remaining.length && !!sharesAvailable(pick.asset, '0', orders) &&
        !orders.some(row => row.market.toLowerCase() === condition && row.side.toUpperCase() === 'SELL') &&
        typeof cash.balance === 'string' && /^\d+$/.test(cash.balance) && BigInt(cash.balance) === onChain;
    },
  };
}
