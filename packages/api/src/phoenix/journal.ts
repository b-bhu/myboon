import { DatabaseSync } from 'node:sqlite'
import { check } from './accounts.js'

// Submitted registrations survive expiry until signature and account reconciliation. This
// protects child selection across concurrent API workers on the same volume.
export class Journal {
  private readonly db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(
      'PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS phoenix_intent (authority TEXT PRIMARY KEY, expiry INTEGER, payload TEXT)',
    )
  }
  claim(authority: string, height: number, expiry: number, payload: Pending) {
    this.db
      .prepare("DELETE FROM phoenix_intent WHERE expiry < ? AND COALESCE(json_extract(payload,'$.submitted'),0)=0")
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
  close() {
    this.db.close()
  }
}
export type Pending = {
  kind: 'order' | 'transfer' | 'standard' | 'referral'
  message: string
  blockhash: string
  signature?: string
  submitted?: boolean
  code?: string
}
