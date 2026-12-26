import type { Evidence } from './conditional-state.js'
import { DatabaseSync } from 'node:sqlite'
import { check } from './accounts.js'

// Submitted registrations survive expiry until signature and account reconciliation. This
// protects child selection across concurrent API workers on the same volume.
export class Journal {
  private readonly db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(
      'PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS phoenix_protection (authority TEXT, signature TEXT, evidence TEXT, PRIMARY KEY(authority,signature))',
    )
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS phoenix_intent (authority TEXT PRIMARY KEY, expiry INTEGER, payload TEXT)',
    )
    // Reservations can be reclaimed by any worker, even before the wallet's
    // first signature poll. Archive the exact draft atomically with deletion.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS phoenix_order_draft (
        authority TEXT, message TEXT, evidence TEXT, PRIMARY KEY(authority,message)
      );
      CREATE TRIGGER IF NOT EXISTS phoenix_archive_protected BEFORE DELETE ON phoenix_intent
      WHEN json_extract(OLD.payload,'$.evidence') IS NOT NULL
      BEGIN
        INSERT OR IGNORE INTO phoenix_order_draft VALUES (
          OLD.authority,json_extract(OLD.payload,'$.message'),json_extract(OLD.payload,'$.evidence')
        );
      END;
    `)
  }
  archived(authority: string, message: string): Evidence | undefined {
    const row = this.db
      .prepare('SELECT evidence FROM phoenix_order_draft WHERE authority=? AND message=?')
      .get(authority, message)
    return row ? JSON.parse(String(row.evidence)) : undefined
  }
  hasArchived(authority: string) {
    return !!this.db.prepare('SELECT 1 FROM phoenix_order_draft WHERE authority=? LIMIT 1').get(authority)
  }
  claim(authority: string, height: number, expiry: number, payload: Pending) {
    this.db
      .prepare(
        "DELETE FROM phoenix_intent WHERE expiry < ? AND COALESCE(json_extract(payload,'$.submitted'),0)=0",
      )
      .run(height)
    check(
      this.db
        .prepare('INSERT OR IGNORE INTO phoenix_intent VALUES (?,?,?)')
        .run(authority, expiry, JSON.stringify(payload)).changes === 1,
      'INTENT_PENDING',
      409,
    )
  }
  read(authority: string) {
    const row = this.db.prepare('SELECT * FROM phoenix_intent WHERE authority=?').get(authority)
    if (row) return { expiry: Number(row.expiry), payload: JSON.parse(String(row.payload)) as Pending }
  }
  replace(authority: string, prior: Pending, next: Pending) {
    check(
      this.db
        .prepare('UPDATE phoenix_intent SET payload=? WHERE authority=? AND payload=?')
        .run(JSON.stringify(next), authority, JSON.stringify(prior)).changes === 1,
      'INTENT_PENDING',
      409,
    )
  }
  clearConfirmed(authority: string, prior: Pending) {
    this.db
      .prepare('DELETE FROM phoenix_intent WHERE authority=? AND payload=?')
      .run(authority, JSON.stringify(prior))
  }
  record(authority: string, signature: string, evidence: Evidence) {
    this.db
      .prepare('INSERT OR IGNORE INTO phoenix_protection VALUES (?,?,?)')
      .run(authority, signature, JSON.stringify(evidence))
  }
  evidence(authority: string, signature: string): Evidence | undefined {
    const row = this.db
      .prepare('SELECT evidence FROM phoenix_protection WHERE authority=? AND signature=?')
      .get(authority, signature)
    return row ? JSON.parse(String(row.evidence)) : undefined
  }
  // Read and advance under one writer lock. A concurrent reader may already
  // have committed a newer version or more leg/parent evidence.
  checkpoint(authority: string, signature: string, version: NonNullable<Evidence['collectionVersion']>) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const prior = this.evidence(authority, signature)
      let latest: Evidence | undefined
      if (prior) {
        const slot = prior.collectionVersion?.slot ?? prior.observed?.collectionSlot ?? 0
        const sequence = prior.collectionVersion?.sequence ?? prior.observed?.collectionSequence ?? '0'
        if (version.slot >= slot && BigInt(version.sequence) >= BigInt(sequence)) {
          latest = { ...prior, collectionVersion: version }
          if (!prior.collectionVersion || version.slot !== slot || version.sequence !== sequence)
            this.db
              .prepare('UPDATE phoenix_protection SET evidence=? WHERE authority=? AND signature=?')
              .run(JSON.stringify(latest), authority, signature)
        }
      }
      this.db.exec('COMMIT')
      return latest
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
  observe(
    authority: string,
    signature: string,
    prior: Evidence,
    observed: NonNullable<Evidence['observed']>,
  ) {
    return (
      this.db
        .prepare('UPDATE phoenix_protection SET evidence=? WHERE authority=? AND signature=? AND evidence=?')
        .run(JSON.stringify({ ...prior, observed }), authority, signature, JSON.stringify(prior)).changes ===
      1
    )
  }
  close() {
    this.db.close()
  }
}
export type Pending = {
  kind: 'order' | 'exits' | 'cancel' | 'transfer' | 'standard' | 'referral'
  message: string
  blockhash: string
  signature?: string
  submitted?: boolean
  code?: string
  evidence?: Evidence
}
