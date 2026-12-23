import assert from 'node:assert/strict'
import test from 'node:test'
import { failureDetails } from './diagnostics.js'
import { runPass, type Worker } from './worker.js'

for (const mode of ['read-only', 'timeout', 'write rejected']) {
  test('bounded cleanup when ' + mode, async () => {
    const statements: string[][] = []
    let destroyed = 0
    let connections = 0
    const pool = {
      async connect() {
        connections++
        if (mode === 'timeout' && connections === 2) throw Object.assign(Error(), { code: 'ETIMEDOUT' })
        const log: string[] = []
        statements.push(log)
        return {
          on() {},
          async query(sql: string) {
            log.push(sql.split(' ')[0]!)
            if (sql.startsWith('update')) throw Object.assign(Error('private'), { code: '25006' })
            return { rows: [{ transaction_read_only: mode === 'write rejected' ? 'off' : 'on' }] }
          },
          release(drop: boolean) { if (drop) destroyed++ },
        }
      },
    }
    const details = await runPass({ pool } as unknown as Worker).then(() => assert.fail(), failureDetails)
    assert.equal(details.stage, 'cleanup')
    assert.equal(details.code, mode === 'timeout' ? 'ETIMEDOUT' : '25006')
    assert.equal(connections, mode === 'write rejected' ? 1 : 2)
    assert.equal(destroyed, statements.length)
    for (const commands of statements) {
      assert.deepEqual(commands, mode === 'write rejected'
        ? ['begin', 'show', 'update', 'rollback'] : ['begin', 'show', 'rollback'])
    }
  })
}
