import { decode, owned, preferenceKey, type Fields, type Patch, type Scope } from './market-chart.preference-codec';

export interface PreferenceStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
export type PreferenceStatus = 'disabled' | 'hydrating' | 'ready' | 'degraded' | 'unsupported';
type Failure = 'read' | 'write' | 'remove' | 'cleanup';
type Snapshot = {
  fields: Fields;
  status: PreferenceStatus;
  failure?: Failure;
  dirty: boolean;
  dirtyFields: readonly (keyof Fields)[];
  generation: number;
};
const cleanupMarker = JSON.stringify({ version: 2, erasing: true });
const owners = new WeakMap<PreferenceStorage, Map<string, Session>>();

export function sessionFor(storage: PreferenceStorage, user: string) {
  let sessions = owners.get(storage);
  if (!sessions) owners.set(storage, sessions = new Map());
  let session = sessions.get(user);
  if (!session || session.closed) {
    session = new Session(storage, user, session);
    sessions.set(user, session);
  }
  return session;
}

// Only index mutations share a user queue. A slow instrument read must never block a venue.
class Session {
  readonly slots = new Map<string, Slot>();
  readonly index: string;
  private readonly cleanup: string;
  private fallback = false;
  private keys = new Set<string>();
  private opening?: Promise<void>;
  private metadata: Promise<unknown> = Promise.resolve();
  closed = false;
  closing?: Promise<void>;

  constructor(readonly storage: PreferenceStorage, readonly user: string, private previous?: Session) {
    this.index = preferenceKey('index', { user })!;
    this.cleanup = preferenceKey('cleanup', { user })!;
  }
  private save(erasing: boolean) {
    return this.storage.setItem(this.index, JSON.stringify({ version: 2, keys: [...this.keys], erasing }));
  }
  private async erase() {
    const results = await Promise.allSettled([...this.keys].map(key => this.storage.removeItem(key)));
    if (results.some(r => r.status === 'rejected')) throw Error('Chart cleanup incomplete');
    await this.storage.removeItem(this.index);
    if (this.fallback) {
      try {
        await this.storage.removeItem(this.cleanup);
      } catch (error) {
        // Startup discovers pending erasure through the index. Keep a failed
        // final marker removal discoverable even though the records are gone.
        await this.save(true);
        throw error;
      }
      this.fallback = false;
    }
    this.keys.clear();
  }
  open() {
    return this.opening ??= this.loadIndex().catch(error => {
      this.opening = undefined;
      throw error;
    });
  }
  private async loadIndex() {
    // If even the durable marker failed, a new login on this owner must still finish erasure.
    const previous = this.previous;
    if (previous) {
      try { await previous.closing; }
      catch { await previous.finishErasure(); }
      this.previous = undefined;
    }
    const raw = await this.storage.getItem(this.index);
    if (raw === null) return;
    const index = JSON.parse(raw);
    if (index?.version !== 2 || !Array.isArray(index.keys) || typeof index.erasing !== 'boolean' ||
        !index.keys.every((key: unknown) => owned(key, this.user))) throw Error('Invalid chart index');
    this.keys = new Set(index.keys);
    this.fallback = await this.hasCleanupIntent();
    // A closing session drains its writers in finishErasure before removing records.
    if (!this.closed && (index.erasing || this.fallback)) await this.erase();
  }
  private async hasCleanupIntent() {
    const marker = await this.storage.getItem(this.cleanup);
    if (marker !== null && marker !== cleanupMarker) throw Error('Invalid cleanup marker');
    return marker !== null;
  }
  register(key: string) {
    const operation = this.metadata.then(async () => {
      if (this.closed || this.keys.has(key)) return;
      // An interrupted sign-out with no index has no records to erase. Retire its
      // marker before creating an index for a later session.
      if (!this.keys.size && await this.hasCleanupIntent()) {
        if (this.closed) return;
        await this.storage.removeItem(this.cleanup);
        // Sign-out may have started while the orphan removal was in flight.
        if (this.closed) await this.storage.setItem(this.cleanup, cleanupMarker);
      }
      if (this.closed) return;
      this.keys.add(key);
      try { await this.save(false); }
      catch (error) { this.keys.delete(key); throw error; }
    });
    this.metadata = operation.catch(() => {});
    return operation;
  }
  slot(scope: Scope, key: string) {
    let slot = this.slots.get(key);
    if (!slot) this.slots.set(key, slot = new Slot(this, scope, key));
    return slot;
  }
  private async finishErasure() {
    // The index may still be loading or a registration may overwrite it. Record
    // intent on its own key before waiting for either operation.
    const intent = this.storage.setItem(this.cleanup, cleanupMarker).then(() => true, () => false);
    try {
      await this.open();
    } catch (error) {
      if (!await intent) await this.storage.setItem(this.cleanup, cleanupMarker);
      throw error;
    }
    await this.metadata;
    const slots = [...this.slots.values()];
    // Registration precedes every record write. Never expand the erase list from mounted defaults.
    // Mark the settled index too, so either write can protect a restart.
    const marked = this.keys.size > 0 && await this.save(true).then(() => true, () => false);
    this.fallback = await intent || this.fallback;
    if (!this.keys.size && !this.fallback) return;
    await Promise.all(slots.map(slot => slot.writing));
    try {
      await this.erase();
    } catch (error) {
      if (!marked && !this.fallback) await this.save(true);
      throw error;
    }
  }
  signOut() {
    if (this.closing) return this.closing;
    this.closed = true;
    this.closing = this.finishErasure();
    this.slots.forEach(slot => slot.invalidate());
    return this.closing;
  }
}

export class Slot {
  snapshot: Snapshot;
  readonly listeners = new Set<() => void>();
  private read = 0;
  private pending: Patch[] = [];
  private reconciling = false;
  writing?: Promise<void>;
  private scheduled = false;
  constructor(readonly session: Session | undefined, readonly scope: Scope, readonly key: string) {
    this.snapshot = { fields: {}, status: session ? 'hydrating' : 'disabled', dirty: false, dirtyFields: [], generation: 0 };
  }
  private update(change: Partial<Snapshot>) {
    const dirtyFields = new Set(this.snapshot.dirtyFields);
    if (change.dirty === false) dirtyFields.clear();
    else if (change.dirty && change.fields) {
      for (const key of Object.keys(change.fields) as (keyof Fields)[]) {
        if (change.fields[key] !== this.snapshot.fields[key]) dirtyFields.add(key);
      }
    }
    this.snapshot = { ...this.snapshot, ...change, dirtyFields: [...dirtyFields] };
    this.listeners.forEach(listener => listener());
  }
  invalidate() {
    this.read++;
    this.pending = [];
    this.update({ generation: this.snapshot.generation + 1, fields: {}, dirty: false, status: 'disabled', failure: undefined });
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    if (this.session && !this.reconciling && this.listeners.size === 1 && this.snapshot.status === 'hydrating' && !this.writing) this.hydrate();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size && this.session) {
        // A detached dirty read still needs reconciliation, but the old reply no longer owns the record.
        if (this.snapshot.status === 'hydrating' && !this.writing && !this.reconciling) {
          this.read++;
          if (this.pending.length) {
            this.reconciling = true;
            void this.hydrate().finally(() => { this.reconciling = false; });
          }
        }
        this.flush();
        this.release();
      }
    };
  }
  private release() {
    if (!this.listeners.size && !this.writing && !this.pending.length && !this.snapshot.dirty &&
        this.session?.slots.get(this.key) === this) this.session.slots.delete(this.key);
  }
  private async hydrate() {
    const session = this.session!;
    const ticket = ++this.read;
    const current = () => ticket === this.read && !session.closed;
    this.update({ status: 'hydrating', failure: undefined });
    let failure: Failure = 'cleanup';
    try {
      await session.open();
      if (!current()) return;
      failure = 'read';
      const raw = await session.storage.getItem(this.key);
      if (!current()) return;
      const fields = decode(this.scope, raw);
      if (fields === 'unsupported') {
        this.update({ status: 'unsupported' });
        return;
      }
      this.update({ fields: this.pending.reduce((base, patch) => patch(base), fields), status: 'ready' });
      this.pending = [];
      this.flush();
    } catch {
      if (current()) this.update({ status: 'degraded', failure });
    }
  }
  commit(patch: Patch) {
    const { fields, status, failure } = this.snapshot;
    if (this.session?.closed) return;
    if (status === 'hydrating' || failure === 'read' || failure === 'cleanup') this.pending.push(patch);
    this.update({ fields: patch(fields), dirty: !!this.session });
    if (!this.scheduled && this.session) {
      this.scheduled = true;
      void Promise.resolve().then(() => { this.scheduled = false; this.flush(); });
    }
  }
  flush() {
    const session = this.session;
    const { fields, status, dirty, generation } = this.snapshot;
    if (!session || session.closed || this.writing || status !== 'ready' || !dirty) return;
    this.writing = (async () => {
      try {
        await session.register(this.key);
        if (session.closed || generation !== this.snapshot.generation) return;
        await session.storage.setItem(this.key, JSON.stringify({ version: 2, ...fields }));
        if (generation === this.snapshot.generation && fields === this.snapshot.fields) this.update({ dirty: false });
      } catch {
        if (generation === this.snapshot.generation) this.update({ status: 'degraded', failure: 'write' });
      }
    })().then(() => this.finished(generation));
  }
  private finished(generation: number) {
    if (generation !== this.snapshot.generation) return;
    this.writing = undefined;
    this.flush();
    this.release();
  }
  reset(retry = false) {
    const session = this.session;
    if (!session || session.closed) return;
    const generation = this.snapshot.generation + 1;
    this.read++;
    this.pending = [];
    const fields = retry ? this.snapshot.fields : {};
    const previous = this.writing;
    this.writing = (async () => {
      try {
        await previous;
        await session.open();
        if (generation !== this.snapshot.generation) return;
        await session.storage.removeItem(this.key);
        if (generation === this.snapshot.generation) {
          this.pending = [];
          this.update({ status: 'ready' });
        }
      } catch {
        if (generation === this.snapshot.generation) this.update({ status: 'degraded', failure: 'remove', dirty: true });
      }
    })().then(() => this.finished(generation));
    this.update({ generation, fields, status: 'hydrating', failure: undefined, dirty: !!Object.keys(fields).length });
    return this.writing;
  }
  retry() {
    switch (this.snapshot.failure) {
      case 'remove': return this.reset(true);
      case 'write':
        this.update({ status: 'ready', failure: undefined });
        this.flush();
        return this.writing;
      case 'cleanup':
      case 'read': return this.hydrate();
    }
  }
}
