import {
  availableBudget,
  attach,
  check,
  grid,
  initial,
  legs,
  sizing,
  type Draft,
  type Intent,
  type Market,
} from './draft';
import { account, fresh, review, type Snapshot, type Review, type Build, type Preview } from './review';
import {
  authorize,
  decode,
  readback,
  verifiedExits,
  unexpired,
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
type Quote = { intent: Intent; review: Review; until: number };
type Final = { slot: number; intent: Intent; build: Build; review: Review; changed: boolean; until: number };
export type State = {
  draft: Draft;
  revision: number;
  stage:
    | 'loading'
    | 'blocked'
    | 'editing'
    | 'ready'
    | 'pricing'
    | 'quoted'
    | 'building'
    | 'final'
    | 'signing';
  outcome?: 'sending' | 'confirming' | 'placed' | 'failed' | 'unknown' | 'expired';
  checkExits?: boolean;
  error?: string;
  notice?: string;
  available?: number;
  signatures?: string[];
  selected?: string;
  result?: string[];
  reference?: string;
  quote?: Quote;
  final?: Final;
};
const message = (e: unknown) => (e instanceof Error ? e.message : 'Phoenix unavailable. Refresh.');
const busy = new Set<string>();
export class Session {
  state: State;
  private generation = 0;
  private stopped = true;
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
      if (this.state.stage === 'final') void this.reconcileClosed();
    };
  }
  private async reconcileClosed() {
    await this.api.read(this.receipt?.signature).catch(() => null);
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
      final: undefined,
      reference: undefined,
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
      if (r) this.update({ result: readback(s, r) });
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
    if (!this.closing && this.state.stage === 'pricing') return;
    if (this.stopped || ['signing', 'building', 'final'].includes(this.state.stage)) return;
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
      reference: undefined,
      quote: undefined,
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
      this.update({ stage: 'pricing' });
      this.timer = setTimeout(() => void this.price(id, draft, intent), 300);
    } catch (e) {
      this.update({ error: message(e) });
    }
  }
  private async price(id: number, d: Draft, base: Intent) {
    let trusted = false;
    try {
      const s = await this.api.read(this.receipt?.signature);
      if (!this.current(id)) return;
      this.observe(s);
      account(s, this.authority, this.closing);
      this.accountState = s;
      if (this.receipt) this.update({ result: readback(s, this.receipt) });
      const available = this.usable(d);
      this.update({ available });
      trusted = true;
      if (!this.closing && d.marginMode === 'isolated')
        check(
          available != null && available >= Number(d.isolated),
          'Check usable isolated margin and withdrawable USDC.',
        );
      const tick = grid(this.market)!.tick;
      const proposed = async (i: Intent) => {
        trusted = false;
        const res = await this.api.preview(i);
        check(this.current(id));
        const head = await this.rpc.getSlot('confirmed');
        check(this.current(id));
        fresh(res.slot, head);
        fresh(s.slot, head);
        const terms = review(res, i, this.market, s);
        trusted = true;
        return terms;
      };
      let reference = base.limitPrice;
      let intent = base;
      let terms: Review;
      if (!reference) {
        terms = await proposed(base);
        if (!this.current(id)) return;
        reference = terms.reference;
        this.update({ reference });
        if (legs.some((k) => d[k].value)) {
          intent = attach(d, base, reference, tick);
          terms = await proposed(intent);
          check(terms.reference === reference, 'Market moved. Hold again to update TP/SL.');
        }
      } else {
        intent = attach(d, base, reference, tick);
        terms = await proposed(intent);
      }
      if (!this.current(id)) return;
      const quote = { intent, review: terms, until: Date.now() + 10000 };
      if (!this.closing) {
        this.update({ quote });
        return quote;
      }
      this.update({ stage: 'quoted', quote });
      this.timer = setTimeout(() => this.expire(id), 10000);
    } catch (e) {
      if (!this.current(id)) return;
      if (!trusted) {
        this.accountState = undefined;
        this.update({
          available: undefined,
          result: this.receipt
            ? ['Protection unknown. Refresh original signature ' + this.receipt.signature]
            : undefined,
        });
      }
      this.update({ stage: this.closing ? 'editing' : 'ready', error: message(e), reference: undefined });
      if (this.accountState?.pending || /pending Phoenix|REFRESH PENDING/i.test(message(e)))
        this.update({ stage: 'blocked', available: undefined });
    }
  }
  private expire(id: number) {
    if (!this.current(id)) return;
    if (this.state.final) {
      if (!this.closing) {
        this.update({ stage: 'blocked', outcome: 'expired', final: undefined, quote: undefined });
        void this.reconcileClosed();
        return;
      }
      void this.refresh('Final review expired. Check pending status.');
      return;
    }
    this.update({
      stage: this.closing ? 'editing' : 'ready',
      quote: undefined,
      reference: undefined,
      error: this.closing
        ? 'Quote expired. Refresh before confirming.'
        : 'Order expired. Hold again to retry.',
    });
  }
  interrupt() {
    if (!this.closing && this.state.stage === 'pricing') {
      this.update({
        stage: 'ready',
        revision: this.invalidate(),
        quote: undefined,
        reference: undefined,
        error: 'Order interrupted. Hold again to retry.',
      });
      return;
    }
    if (this.state.stage === 'building') {
      this.invalidate();
      this.update({ stage: 'blocked', quote: undefined, error: 'Review interrupted. Check pending status.' });
    } else if (this.state.stage === 'final') void this.refresh('Review interrupted. Check pending status.');
  }
  async hold() {
    const { stage, quote, final } = this.state;
    if (this.stopped || busy.has(this.authority)) return;
    if (stage === 'final' && final?.changed) return this.send(final);
    if (this.closing) {
      if (stage !== 'quoted' || !quote) return;
      return this.build(quote);
    }
    if (stage !== 'ready') return;
    const id = this.invalidate();
    const draft = this.state.draft;
    this.update({
      stage: 'pricing',
      revision: id,
      error: undefined,
      notice: undefined,
      quote: undefined,
      reference: undefined,
    });
    const freshQuote = await this.price(id, draft, sizing(draft, this.market, this.authority));
    if (!this.current(id) || !freshQuote) return;
    if (busy.has(this.authority)) {
      this.update({
        stage: 'ready',
        quote: undefined,
        reference: undefined,
        error: 'Another order is in progress.',
      });
      return;
    }
    await this.build(freshQuote);
  }
  private async build(quote: Quote) {
    if (Date.now() >= quote.until) return this.expire(this.generation);
    busy.add(this.authority);
    const id = this.invalidate();
    this.update({ stage: 'building', revision: id });
    let recovering = false;
    try {
      const slot = await this.rpc.getSlot('confirmed');
      if (!this.current(id)) return;
      fresh(this.accountState!.slot, slot);
      check(Date.now() < quote.until, 'Quote expired');
      const requestedAt = Date.now();
      const build = await this.api.build(quote.intent);
      if (!this.current(id)) return;
      decode(build, this.authority);
      await unexpired(build, this.rpc);
      if (!this.current(id)) return;
      // Re-read signed cross exposure. This build itself owns the reservation.
      const snapshot = await this.api.read(this.receipt?.signature);
      if (!this.current(id)) return;
      this.observe(snapshot);
      check(
        snapshot.pending?.kind === 'order' && snapshot.pending.expiry === build.expiry,
        'Order reservation unavailable. Refresh.',
      );
      const terms = review(build, quote.intent, this.market, { ...snapshot, pending: null });
      check(
        JSON.stringify(terms.backing) === JSON.stringify(quote.review.backing),
        'Cross collateral or resting orders changed. Refresh.',
      );
      const until = requestedAt + (terms.plan === 'none' ? 30000 : 10000);
      check(Date.now() < until, 'Order review expired. Refresh.');
      const changed = JSON.stringify(terms) !== JSON.stringify(quote.review);
      this.update({
        stage: 'final',
        final: {
          slot: Math.min(slot, snapshot.slot),
          intent: quote.intent,
          build,
          review: terms,
          changed,
          until,
        },
      });
      this.timer = setTimeout(() => this.expire(id), until - Date.now());
    } catch (e) {
      if (this.current(id)) {
        recovering = true;
        busy.delete(this.authority);
        this.update({ stage: 'blocked' });
        await this.refresh(message(e));
      }
    } finally {
      if (!recovering) {
        busy.delete(this.authority);
        if (!this.current(id)) await this.reconcileClosed();
      }
    }
    // A completed hold authorizes unchanged terms only. Close has its own review UI.
    if (!this.closing && this.current(id) && this.state.final && !this.state.final.changed)
      await this.send(this.state.final);
  }
  // Close sheet waits for final terms to be laid out.
  presented(final: Final) {
    if (!final.changed && this.state.final === final) void this.send(final);
  }
  // Only the receipt dispatched by this sheet can complete this order.
  // Poll the signed transaction, never the submission endpoint.
  private async confirmOrder(id: number, receipt: Receipt, attempt = 0) {
    if (!this.current(id)) return;
    try {
      const snapshot = await this.api.read(receipt.signature);
      if (!this.current(id)) return;
      this.observe(snapshot);
      if (snapshot.confirmation === 'failed') {
        this.update({ outcome: 'failed' });
        return;
      }
      if (snapshot.confirmation === 'finalized' || snapshot.confirmation === 'confirmed') {
        const result = readback(snapshot, receipt);
        this.update({
          outcome: 'placed',
          result,
          checkExits: receipt.protected && !verifiedExits(snapshot, receipt),
        });
        return;
      }
    } catch {
      // RPC and account indexing can lag submission. Never infer success on timeout.
    }
    if (!this.current(id)) return;
    if (attempt >= 9) {
      this.update({ outcome: 'unknown' });
      return;
    }
    this.timer = setTimeout(() => void this.confirmOrder(id, receipt, attempt + 1), 2000);
  }
  private async send(f: Final) {
    if (this.stopped || this.state.stage !== 'final' || busy.has(this.authority)) return;
    busy.add(this.authority);
    const id = this.invalidate();
    this.update({ stage: 'signing', revision: id });
    let attempted = false;
    let notice = this.closing
      ? 'Close submitted. Check fills, remaining position and exits.'
      : 'Submitted. Check transaction, fills and exits separately.';
    try {
      await authorize(
        f.build,
        f.review,
        this.market.venueSymbol,
        this.authority,
        this.rpc,
        this.sign,
        () => this.current(id) && Date.now() < f.until,
        (r) => this.api.save(r),
        async () => {
          check(this.current(id));
          const snapshot = await this.api.read();
          const head = await this.rpc.getSlot('confirmed');
          check(this.current(id));
          fresh(f.slot, head);
          fresh(snapshot.slot, head);
          this.observe(snapshot);
          check(
            snapshot.pending?.kind === 'order' && snapshot.pending.expiry === f.build.expiry,
            'Order reservation changed. Refresh.',
          );
          const current = review(f.build, f.intent, this.market, { ...snapshot, pending: null });
          check(
            JSON.stringify(current) === JSON.stringify(f.review),
            'Account exposure changed. Review a new quote.',
          );
        },
        (r) => {
          this.receipt = r;
          attempted = true;
          if (!this.closing) this.update({ outcome: 'sending' });
        },
      );
    } catch (e) {
      notice = message(e);
    } finally {
      busy.delete(this.authority);
      if (this.current(id)) {
        if (!this.closing && attempted && this.receipt) {
          this.update({
            stage: 'blocked',
            outcome: 'confirming',
            final: undefined,
            quote: undefined,
            notice: undefined,
            error: undefined,
          });
          await this.confirmOrder(id, this.receipt);
        } else {
          this.update({ stage: 'blocked', draft: attempted ? initial(this.market) : this.state.draft });
          await this.refresh(notice);
        }
      } else await this.reconcileClosed();
    }
  }
}
