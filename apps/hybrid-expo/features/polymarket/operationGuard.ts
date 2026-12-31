import { parseInspectionTarget, type PolymarketInspectionTarget } from './polymarket.navigation';
import { createSingleFlightLock, runSingleFlight } from './singleFlight';

export type OperationOwner = { signer: string; wallet: string };
export type OperationKind = 'buy' | 'setup' | 'move' | 'sell' | 'cancel' | 'claim';
export type OperationIntent = {
  owner: OperationOwner;
  kind: OperationKind;
  /** Stable resource, independent of the latest quote, amount or expiry. */
  subject: string;
  target?: PolymarketInspectionTarget;
};
// Only the settlement evidence needed for checking the original receipt.
// Never persist a wallet request, signature or mutable account balance.
export type ClaimRecord = {
  settledAt: number | null;
  legs: { assetId: string; index: 0 | 1; label: string; shares: string; gross: string; basis?: string }[];
  confirmedAt?: number;
  creditedAt?: number;
  evidence?: {
    assetId: string;
    balance: string;
    reserved: string;
    block: number;
    receiptBlock?: number;
    receiptAt?: number;
    creditBlock?: number;
  };
};
export type OperationIds = {
  claim?: ClaimRecord;
  orderId?: string; tradeIds?: string[]; transactionId?: string; transactionHash?: string; runId?: string;
  /** Optional on older operations. A placement refusal has no order ID. */
  orderType?: 'GTD' | 'GTC' | 'FOK';
  refusal?: 'not_filled' | 'rejected';
};
export type OperationResult = 'accepted' | 'completed' | 'failed' | 'pending';
export type OperationAttempt = Omit<OperationIntent, 'owner'> & OperationIds & {
  id: string; createdAt: number; state: 'prepared' | OperationResult;
  /** A reviewed predecessor, never inferred from the time or the amount. */
  reviewedAfterId?: string;
};
type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};
export type DispatchContext = {
  id: string;
  current(): boolean;
  /** Await immediately before the first side effect, then check current() synchronously. */
  beforeDispatch(ids?: OperationIds): Promise<void>;
  /** Persist the acknowledgement before polling. May finish after the view has gone. */
  recordIds(ids: OperationIds): Promise<void>;
};
type Work = (context: DispatchContext) => Promise<OperationResult>;
type Verify = (attempt: OperationAttempt, current: () => boolean, recordIds: DispatchContext['recordIds']) => Promise<OperationResult>;
const kinds = new Set(['buy', 'setup', 'move', 'sell', 'cancel', 'claim']);
const states = new Set(['prepared', 'pending', 'accepted', 'completed', 'failed']);
const changed = () => new Error('Review the current wallet and terms again.');
const invalid = () => new Error('Could not verify saved operations.');
const idFields = ['orderId', 'transactionId', 'transactionHash', 'runId'] as const;
const isId = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 512;

export function operationKey({ signer, wallet }: OperationOwner) {
  if (!isId(signer) || !isId(wallet)) throw changed();
  return 'myboon:polymarket:production:operations:v1:' + JSON.stringify([signer.toLowerCase(), wallet.toLowerCase()]);
}

function mergeIds(row: OperationAttempt, ids: OperationIds) {
  if (ids.claim !== undefined) {
    const claim = ids.claim;
    const old = row.claim;
    const decimal = (s: string) => typeof s === 'string' && /^\d{1,78}(?:\.\d{1,6})?$/.test(s);
    const date = (t: number) => Number.isSafeInteger(t) && t > 0;
    const evidence = claim.evidence;
    const selected = row.target?.assetId ?? evidence?.assetId;
    if (row.kind !== 'claim' || !selected || !/^0x[\da-f]{64}$/.test(row.subject) ||
        (row.target && row.subject !== row.target.conditionId.toLowerCase()) ||
        (evidence && (evidence.assetId !== selected || !decimal(evidence.balance) || !decimal(evidence.reserved) ||
          !date(evidence.block) || (evidence.receiptBlock !== undefined && !date(evidence.receiptBlock)) ||
          (evidence.receiptAt !== undefined && !date(evidence.receiptAt)) ||
          (evidence.creditBlock !== undefined && (!claim.creditedAt || !evidence.receiptBlock ||
            !date(evidence.creditBlock) || evidence.creditBlock < evidence.receiptBlock)))) ||
        (old && (old.evidence?.assetId !== evidence?.assetId || old.evidence?.balance !== evidence?.balance ||
          old.evidence?.reserved !== evidence?.reserved || old.evidence?.block !== evidence?.block ||
          (old.evidence?.receiptBlock !== undefined && old.evidence.receiptBlock !== evidence?.receiptBlock) ||
          (old.evidence?.receiptAt !== undefined && old.evidence.receiptAt !== evidence?.receiptAt) ||
          (old.evidence?.creditBlock !== undefined && old.evidence.creditBlock !== evidence?.creditBlock))) ||
        !Array.isArray(claim.legs) || claim.legs.length < 1 || claim.legs.length > 2 ||
        !claim.legs.some(l => l.assetId === selected) ||
        new Set(claim.legs.map(l => l.assetId)).size !== claim.legs.length ||
        new Set(claim.legs.map(l => l.index)).size !== claim.legs.length ||
        !claim.legs.every(l => /^[1-9]\d{0,77}$/.test(l.assetId) && [0, 1].includes(l.index) &&
          isId(l.label) && decimal(l.shares) && decimal(l.gross) && (l.basis === undefined || decimal(l.basis))) ||
        (claim.settledAt !== null && !date(claim.settledAt)) ||
        (claim.confirmedAt !== undefined && !date(claim.confirmedAt)) ||
        (claim.creditedAt !== undefined && (!claim.confirmedAt || !date(claim.creditedAt))) ||
        (old && (old.settledAt !== claim.settledAt || JSON.stringify(old.legs) !== JSON.stringify(claim.legs) ||
          (old.confirmedAt !== undefined && old.confirmedAt !== claim.confirmedAt) ||
          (old.creditedAt !== undefined && old.creditedAt !== claim.creditedAt)))) throw invalid();
    row.claim = claim;
  }
  for (const key of idFields) {
    const id = ids[key];
    if (id === undefined) continue;
    if (!isId(id) || (row[key] && row[key] !== id)) throw invalid();
    row[key] = id;
  }
  if (ids.tradeIds !== undefined) {
    if (!Array.isArray(ids.tradeIds) || !ids.tradeIds.every(isId)) throw invalid();
    row.tradeIds = [...new Set([...(row.tradeIds ?? []), ...ids.tradeIds])];
  }
  if (ids.orderType !== undefined || ids.refusal !== undefined) {
    if (row.kind !== 'buy' && row.kind !== 'sell') throw invalid();
    if (ids.orderType !== undefined) {
      if (!['FOK', 'GTD', 'GTC'].includes(ids.orderType) || (row.orderType && row.orderType !== ids.orderType)) throw invalid();
      row.orderType = ids.orderType;
    }
    if (ids.refusal !== undefined) {
      if (!['not_filled', 'rejected'].includes(ids.refusal) || (row.refusal && row.refusal !== ids.refusal)) throw invalid();
      row.refusal = ids.refusal;
    }
  }
  if (row.refusal && (row.orderId || row.tradeIds?.length || !['failed', 'pending'].includes(row.state))) throw invalid();
}

function parse(raw: string | null, owner: string): OperationAttempt[] {
  if (raw === null) return [];
  const data = JSON.parse(raw);
  if (data.owner !== owner || !Array.isArray(data.rows)) throw invalid();
  const seen = new Set<string>();
  for (const row of data.rows as OperationAttempt[]) {
    if (!row || !isId(row.id) || seen.has(row.id) || !kinds.has(row.kind) || !states.has(row.state) ||
        !isId(row.subject) || !Number.isSafeInteger(row.createdAt) ||
        (row.target !== undefined && !parseInspectionTarget(row.target)) ||
        ((row.kind === 'buy' || row.kind === 'sell') && !row.target)) throw invalid();
    mergeIds(row, row);
    seen.add(row.id);
  }
  const byId = new Map<string, OperationAttempt>();
  // Rows are stored newest first. A predecessor must already exist in this wallet.
  for (let index = data.rows.length - 1; index >= 0; index--) {
    const row: OperationAttempt = data.rows[index];
    if (row.reviewedAfterId !== undefined) {
      const previous = byId.get(row.reviewedAfterId);
      if (!previous || previous.state !== 'failed' || previous.subject !== row.subject ||
          previous.kind !== row.kind) throw invalid();
    }
    byId.set(row.id, row);
  }
  return data.rows;
}

export function latestAttempt(rows: OperationAttempt[], { kind, subject }: OperationIntent) {
  return rows.find(row => row.kind === kind && row.subject === subject);
}

export function orderIntent(owner: OperationOwner, kind: 'buy' | 'sell', target: PolymarketInspectionTarget): OperationIntent {
  return { owner, kind, subject: target.conditionId.toLowerCase() + ':' + target.assetId, target };
}

// A single writer per wallet. Readers never see a partially saved acknowledgement.
// No wallet data is cached here. The persistent record has no terms, signatures,
// API credentials, operation callbacks or reusable approvals.
const writers = new Map<string, Promise<void>>();
const flights = new Map<string, ReturnType<typeof createSingleFlightLock>>();
const listeners = new Set<(key: string) => void>();
// An order snapshot may be older than the cash/position reads it protects.
// Ignore preparations (no send) and unrelated permission or transfer writes.
const orderRevisions = new Map<string, number>();
export function orderRevision(owner: OperationOwner) {
  return orderRevisions.get(operationKey(owner)) ?? 0;
}

export async function readOperationJournal(storage: Pick<Storage, 'getItem'>, owner: OperationOwner) {
  const key = operationKey(owner);
  await writers.get(key);
  return parse(await storage.getItem(key), key);
}

export function createOperationGuard(storage: Storage, enabled: () => boolean) {
  const list = (owner: OperationOwner) => readOperationJournal(storage, owner);
  function subscribe(owner: OperationOwner, refresh: () => void) {
    const key = operationKey(owner);
    const notify = (next: string) => { if (key === next) refresh(); };
    listeners.add(notify);
    return () => { listeners.delete(notify); };
  }
  function update(owner: OperationOwner, edit: (rows: OperationAttempt[]) => OperationAttempt) {
    const key = operationKey(owner);
    const task = (writers.get(key) ?? Promise.resolve()).then(async () => {
      const rows = parse(await storage.getItem(key), key);
      const result = edit(rows);
      await storage.setItem(key, JSON.stringify({ owner: key, rows }));
      if (result.state !== 'prepared' && ['buy', 'sell', 'cancel'].includes(result.kind)) {
        orderRevisions.set(key, (orderRevisions.get(key) ?? 0) + 1);
      }
      for (const notify of listeners) notify(key);
      return result;
    });
    const tail = task.then(() => {}, () => {});
    writers.set(key, tail);
    void tail.then(() => { if (writers.get(key) === tail) writers.delete(key); });
    return task;
  }
  function locked(intent: OperationIntent, work: () => Promise<OperationAttempt>) {
    const key = JSON.stringify([operationKey(intent.owner), intent.kind, intent.subject]);
    const lock = flights.get(key) ?? createSingleFlightLock();
    flights.set(key, lock);
    return runSingleFlight(lock, work).finally(() => {
      if (!lock.active && flights.get(key) === lock) flights.delete(key);
    });
  }
  function start(intent: OperationIntent, reviewedId: string | null, valid: () => boolean, work: Work) {
    return locked(intent, async () => {
      const { owner, subject, kind } = intent;
      let active = true;
      const current = () => active && enabled() && valid();
      const initial = await update(owner, rows => {
        if (!current() || !kinds.has(kind) || !isId(subject)) throw changed();
        const previous = latestAttempt(rows, intent);
        if ((previous?.id ?? null) !== reviewedId || previous?.state === 'pending' ||
          (kind === 'claim' && (subject !== subject.toLowerCase() ||
            (intent.target && subject !== intent.target.conditionId.toLowerCase()) ||
            rows.some(row => row.kind === 'claim' && row.state !== 'prepared' && row.state !== 'failed' &&
              (row.target?.conditionId ?? row.subject).toLowerCase() === subject)))) throw changed();
        const target = intent.target && parseInspectionTarget(intent.target);
        if (!target && (kind === 'buy' || kind === 'sell')) throw changed();
        // A prepared row was never dispatched. A live adapter would hold this lock.
        if (previous?.state === 'prepared') previous.state = 'failed';
        const createdAt = Date.now();
        const row: OperationAttempt = { id: String(createdAt) + '-' + (rows.length + 1),
          subject, kind, createdAt, state: 'prepared', ...(target && { target }),
          ...(previous?.state === 'failed' && { reviewedAfterId: previous.id }) };
        rows.unshift(row);
        return row;
      });
      let dispatched = false;
      let entering = false;
      const write = (mutate: (row: OperationAttempt) => void) => update(owner, rows => {
        const row = rows.find(item => item.id === initial.id);
        if (!row) throw invalid();
        mutate(row);
        return row;
      });
      const beforeDispatch = async (ids: OperationIds = {}) => {
        if (entering || !current()) throw changed();
        entering = true;
        await write(row => {
          if (!current() || row.state !== 'prepared') throw changed();
          mergeIds(row, ids);
          row.state = 'pending';
        });
        if (!current()) throw changed();
        dispatched = true;
      };
      const recordIds = async (ids: OperationIds) => {
        if (!dispatched) throw changed();
        await write(row => mergeIds(row, ids));
      };
      let result: OperationResult;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (!current()) throw changed();
        result = await Promise.race([
          work({ current, id: initial.id, beforeDispatch, recordIds }),
          new Promise<never>((_, reject) => { timer = setTimeout(() => {
            active = false;
            reject(changed());
          }, 90_000); }),
        ]);
      } catch {
        // After the boundary, timeout, interruption and lost ACK are indistinguishable.
        result = dispatched ? 'pending' : 'failed';
      } finally {
        active = false;
        clearTimeout(timer);
      }
      return write(row => {
        if (row.state === 'prepared' || row.state === 'pending') row.state = dispatched ? result : 'failed';
      });
    });
  }

  function check(intent: OperationIntent, id: string, current: () => boolean, verify: Verify) {
    return locked(intent, async () => {
      const row = latestAttempt(await list(intent.owner), intent);
      if (!row || row.id !== id || !current()) throw changed();
      if (row.state !== 'pending' && row.state !== 'prepared') return row;
      // Once the original lock is gone, a preparation without the durable
      // send marker cannot possibly have reached an external service.
      let result: OperationResult;
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        result = row.state === 'prepared' ? 'failed' : await Promise.race([
          verify(row, () => active && current(), async ids => {
            await update(intent.owner, rows => {
              const latest = latestAttempt(rows, intent);
              if (!active || !current() || latest?.id !== id || latest.state !== 'pending') throw changed();
              mergeIds(latest, ids);
              return latest;
            });
          }),
          new Promise<OperationResult>(resolve => { timer = setTimeout(() => resolve('pending'), 30_000); }),
        ]);
      } finally {
        active = false;
        clearTimeout(timer);
      }
      if (!current()) throw changed();
      if (result === 'pending') return row;
      return update(intent.owner, rows => {
        const latest = latestAttempt(rows, intent);
        if (!current() || latest?.id !== id) throw changed();
        if (latest.state === row.state) latest.state = result;
        return latest;
      });
    });
  }
  return { start, check, list, subscribe };
}
