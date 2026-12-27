import {
  availableBudget,
  attach,
  check,
  grid,
  initial,
  indicative,
  sizing,
  type Draft,
  type Intent,
  type Market,
} from './draft';
import { account, fresh, review, type Snapshot, type Review, type Build, type Preview } from './review';
import {
  authorize,
  pastExpiry,
  PreflightRejected,
  readback,
  verifiedExits,
  type Receipt,
  type Rpc,
  type Sign,
} from './execution';

export type Client = {
  read: (signature?: string) => Promise<Snapshot>;
  history?: () => Promise<Receipt[]>;
  load: () => Promise<Receipt | null>;
  save: (receipt: Receipt) => Promise<void | (() => Promise<void>)>;
  preview: (intent: Intent) => Promise<Preview>;
  build: (intent: Intent) => Promise<Build>;
};
export type State = {
  draft: Draft;
  revision: number;
  stage: 'loading' | 'blocked' | 'editing' | 'ready' | 'building' | 'signing';
  outcome?: 'sending' | 'confirming' | 'placed' | 'failed' | 'unknown';
  remainingLots?: number;
  closeSnapshot?: Snapshot;
  checkExits?: boolean;
  error?: string;
  notice?: string;
  available?: number;
  signatures?: string[];
  selected?: string;
  result?: string[];
  closeIntent?: Intent;
  quote?: Review;
};
// A matching transaction alone cannot establish how much of a market close filled.
export function remainingCloseLots(
  snapshot: Snapshot,
  receipt: Receipt,
  close: NonNullable<Draft['closing']>,
) {
  if (snapshot.status !== 'ready' || receipt.index !== close.subaccountIndex) return;
  const accounts = snapshot.accounts?.filter((a) => a.subaccountIndex === receipt.index);
  if (accounts?.length !== 1 || !Array.isArray(accounts[0].positions)) return;
  const rows = accounts[0].positions.filter((p) => p.symbol === receipt.symbol);
  if (!rows.length) return Math.abs(Number(close.positionLots)) === receipt.lots ? 0 : undefined;
  const row = rows[0],
    old = Number(close.positionLots),
    now = Number(row.basePositionLots);
  if (
    rows.length !== 1 ||
    !/^-?\d+$/.test(row.basePositionLots) ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(old) ||
    (now !== 0 &&
      (String(row.positionSequenceNumber) !== close.sequence || Math.sign(now) !== Math.sign(old))) ||
    Math.abs(now) > Math.abs(old) ||
    Math.abs(old) - Math.abs(now) > receipt.lots
  )
    return;
  return Math.abs(now);
}
const message = (e: unknown) => (e instanceof Error ? e.message : 'Phoenix unavailable. Refresh.');
const busy = new Set<string>();
export class Session {
  state: State;
  private generation = 0;
  private stopped = true;
  // Preserve the SDK error for diagnostics. Never render RPC logs or signed payloads.
  submissionError?: unknown;
  private receipt: Receipt | null = null;
  private highest = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private accountState?: Snapshot;
  private emit: () => void = () => {};
  constructor(
    readonly market: Market,
    readonly authority: string,
    private api: Client,
    private rpc: Rpc,
    private sign: Sign,
    private readonly closing = false,
  ) {
    this.state = { draft: initial(market), revision: 0, stage: 'loading' };
  }
  private update(patch: Partial<State>) {
    if (this.stopped) return;
    this.state = { ...this.state, ...patch };
    this.emit();
  }
  private current = (id: number) => !this.stopped && id === this.generation;
  private invalidate() {
    clearTimeout(this.timer);
    return ++this.generation;
  }
  start(emit: () => void, useBalance = false) {
    if (useBalance && !this.closing && this.state.draft.useBalance == null)
      this.state = { ...this.state, draft: { ...this.state.draft, useBalance: true } };
    this.emit = emit;
    this.stopped = false;
    void this.refresh();
    return () => {
      this.stopped = true;
      this.invalidate();
    };
  }
  private observe(s: Snapshot) {
    check(s.authority === this.authority && s.version === 1 && s.traderPdaIndex === 0, 'Account mismatch');
    if (s.slot != null) {
      fresh(s.slot, s.head);
      check(s.slot >= this.highest, 'Stale account. Protection unknown. Refresh.');
      this.highest = s.slot;
    }
  }
  private usable(draft: Draft) {
    if (!this.accountState) return undefined;
    if (this.closing) return undefined;
    const a = account(this.accountState, this.authority);
    if (draft.marginMode === 'cross') return a.availableMarginUsd!;
    return Number.isFinite(a.withdrawableUsdc) && a.withdrawableUsdc! >= 0
      ? Math.min(a.availableMarginUsd!, a.withdrawableUsdc!)
      : undefined;
  }
  async refresh(notice?: string, signature = this.receipt?.signature) {
    if (this.stopped || ['signing', 'building'].includes(this.state.stage)) return;
    const id = this.invalidate();
    this.accountState = undefined;
    this.update({
      stage: 'loading',
      revision: id,
      error: undefined,
      notice,
      available: undefined,
      quote: undefined,
      closeIntent: undefined,
      result: undefined,
    });
    try {
      const records = await this.api.history?.();
      const r = records
        ? (records.find((r) => r.signature === signature) ?? records[0])
        : await this.api.load();
      if (!this.current(id)) return;
      check(!r || r.symbol === this.market.venueSymbol);
      this.receipt = r ?? null;
      this.update({ signatures: records?.map((r) => r.signature), selected: r?.signature });
      const s = await this.api.read(r?.signature);
      if (!this.current(id)) return;
      this.observe(s);
      if (r && !this.closing) this.update({ result: readback(s, r) });
      // A cancelled wallet prompt can leave an unsigned reservation until block expiry.
      // Only re-read while blocked. Never retry a build or send.
      if (s.pending?.kind === 'order')
        this.timer = setTimeout(() => void this.refresh(notice, signature), 5000);
      account(s, this.authority, this.closing);
      check(!busy.has(this.authority), 'Another order is in progress. Refresh.');
      this.accountState = s;
      this.update({ stage: 'editing', available: this.usable(this.state.draft) });
      this.edit(this.state.draft);
    } catch (e) {
      if (this.current(id))
        this.update({
          stage: 'blocked',
          error: message(e),
          result:
            this.state.result ??
            (this.receipt
              ? ['Outcome and protection unknown. Refresh original signature ' + this.receipt.signature]
              : undefined),
        });
    }
  }
  edit(draft: Draft) {
    if (this.stopped || ['signing', 'building'].includes(this.state.stage)) return;
    if (['blocked', 'loading'].includes(this.state.stage)) {
      this.update({ draft });
      return;
    }
    if (draft.useBalance && !this.closing) {
      draft = { ...draft, [draft.marginMode]: availableBudget(this.usable(draft)) };
    }
    const id = this.invalidate();
    this.update({
      stage: 'editing',
      revision: id,
      draft,
      available: this.usable(draft),
      error: undefined,
      quote: undefined,
      closeIntent: undefined,
    });
    if (this.closing ? !draft.closing : !draft[draft.marginMode]) return;
    try {
      let intent: Intent;
      if (this.closing) {
        const { subaccountIndex, lots, sequence, positionLots } = draft.closing!;
        check(lots > 0, 'Select at least one lot.');
        intent = {
          authority: this.authority,
          symbol: this.market.venueSymbol,
          side: draft.side,
          marginMode: draft.marginMode,
          subaccountIndex,
          reduceOnly: true,
          orderType: 'market',
          slippageBps: 50,
          close: { lots, sequence, positionLots },
        };
      } else {
        const base = sizing(draft, this.market, this.authority);
        if (base.limitPrice) attach(draft, base, base.limitPrice, grid(this.market)!.tick);
        if (draft.marginMode === 'isolated' && this.state.available != null)
          check(Number(draft.isolated) <= this.state.available, 'Size exceeds available margin.');
        this.update({ stage: 'ready' });
        return;
      }
      this.update({ stage: 'ready', closeIntent: intent });
      this.timer = setTimeout(() => void this.previewClose(id, intent), 300);
    } catch (e) {
      this.update({ error: message(e) });
    }
  }
  // The close sheet displays an estimate while the slider is being edited.
  private async previewClose(id: number, intent: Intent) {
    try {
      const res = await this.api.preview(intent);
      if (!this.current(id)) return;
      const terms = review(res, intent, this.market, this.accountState!);
      this.update({ quote: terms });
      this.timer = setTimeout(() => {
        if (this.current(id)) this.update({ quote: undefined });
      }, 10000);
    } catch {
      // A missing estimate never prevents a reduce-only close.
    }
  }
  interrupt() {
    if (this.state.stage === 'building') {
      this.invalidate();
      this.update({ stage: 'blocked', quote: undefined, error: 'Order interrupted. Check pending status.' });
    }
  }
  async hold(displayedPrice?: string) {
    const { stage, draft, closeIntent } = this.state;
    const snapshot = this.accountState;
    if (this.stopped || !snapshot || busy.has(this.authority)) return;
    if (stage !== 'ready' || (this.closing && !closeIntent)) return;

    busy.add(this.authority);
    const id = this.invalidate();
    this.update({ stage: 'building', revision: id, error: undefined, notice: undefined, quote: undefined });
    this.submissionError = undefined;
    let attempted = false;
    let notice: string | undefined;
    try {
      let intent: Intent;
      if (this.closing) {
        intent = closeIntent!;
      } else {
        const base = sizing(draft, this.market, this.authority);
        const tick = grid(this.market)!.tick;
        // Freeze the exits displayed at the hold. The server prices the bounded IOC.
        const reference = base.limitPrice ?? displayedPrice ?? indicative(this.market.markPrice, tick);
        intent = attach(draft, base, reference, tick);
      }
      const build = await this.api.build(intent);
      if (!this.current(id)) return;
      const terms = review(build, intent, this.market, snapshot);
      this.update({ stage: 'signing' });
      await authorize(
        build,
        terms,
        this.market.venueSymbol,
        this.authority,
        this.rpc,
        this.sign,
        () => this.current(id),
        (r) => this.api.save(r),
        (r) => {
          this.receipt = r;
          attempted = true;
          this.update({ outcome: 'sending' });
        },
      );
    } catch (e) {
      this.submissionError = e;
      notice = message(e);
    } finally {
      busy.delete(this.authority);
      if (this.current(id)) {
        if (this.submissionError instanceof PreflightRejected) {
          this.update({ stage: 'blocked', outcome: 'failed', error: notice });
        } else if (attempted && this.receipt) {
          this.update({ stage: 'blocked', outcome: 'confirming' });
          await this.confirmOrder(id, this.receipt);
        } else {
          this.update({ stage: 'blocked', draft: attempted ? initial(this.market) : draft });
          await this.refresh(notice);
        }
      }
    }
  }
  // Only the receipt dispatched by this sheet can complete this order.
  // Poll the signed transaction, never the submission endpoint.
  private async confirmOrder(id: number, receipt: Receipt, attempt = 0, expired = false) {
    if (!this.current(id)) return;
    try {
      // Check the signature after observing expiry, including the final valid block.
      if (attempt % 3 === 0 && !expired) expired = await pastExpiry(this.rpc, receipt.expiry);
      if (!this.current(id)) return;
      const snapshot = await this.api.read(receipt.signature);
      if (!this.current(id)) return;
      this.observe(snapshot);
      if (this.closing) {
        const close = this.state.draft.closing!;
        const remainingLots = remainingCloseLots(snapshot, receipt, close);
        if (snapshot.confirmation === 'failed') {
          this.update({ outcome: 'failed', remainingLots });
          return;
        }
        if (
          snapshot.confirmation === 'finalized' &&
          remainingLots !== undefined &&
          !snapshot.pending &&
          (remainingLots !== Math.abs(Number(close.positionLots)) || attempt >= 2)
        ) {
          this.update({ outcome: 'placed', remainingLots, closeSnapshot: snapshot });
          return;
        }
        this.update({ remainingLots });
      } else if (snapshot.confirmation === 'failed') {
        this.update({ outcome: 'failed' });
        return;
      } else if (snapshot.confirmation === 'finalized' || snapshot.confirmation === 'confirmed') {
        const result = readback(snapshot, receipt);
        this.update({
          outcome: 'placed',
          result,
          checkExits: receipt.protected && !verifiedExits(snapshot, receipt),
        });
        return;
      }
      if (expired && !snapshot.confirmation) {
        this.update({ outcome: 'unknown', error: 'Transaction expired without confirmation.' });
        return;
      }
    } catch {
      // RPC and account indexing can lag submission. Never infer success on timeout.
    }
    if (!this.current(id)) return;
    if (attempt >= 74) {
      this.update({ outcome: 'unknown' });
      return;
    }
    this.timer = setTimeout(() => void this.confirmOrder(id, receipt, attempt + 1, expired), 2000);
  }
}
