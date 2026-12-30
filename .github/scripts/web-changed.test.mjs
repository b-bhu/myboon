// Run with node --test .github/scripts/web-changed.test.mjs and the repo's pnpm.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { webChanged } from './web-changed.mjs'

test('only website inputs and its resolved dependencies trigger a deployment', () => {
  const original = process.cwd()
  const dir = mkdtempSync(join(tmpdir(), 'web-filter-test-'))
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const snapshot = (file, contents) => {
    writeFileSync(file, contents)
    git('add', '.')
    return git('write-tree')
  }
  try {
    process.chdir(dir)
    git('init', '--quiet')
    mkdirSync('apps/web', { recursive: true })
    writeFileSync('package.json', '{"private":true}')
    writeFileSync('pnpm-workspace.yaml', 'packages: ["apps/*"]')
    writeFileSync('apps/web/package.json', '{"name":"@myboon/web","dependencies":{"next":"1.0.0"}}')
    const lock = `lockfileVersion: '9.0'
importers:
  apps/web:
    dependencies:
      next: {specifier: 1.0.0, version: 1.0.0}
  apps/mobile:
    dependencies:
      mobile: {specifier: 1.0.0, version: 1.0.0}
packages:
  next@1.0.0: {resolution: {}}
  child@1.0.0: {resolution: {}}
  child@2.0.0: {resolution: {}}
snapshots:
  next@1.0.0:
    dependencies: {child: 1.0.0}
  child@1.0.0: {}
  child@2.0.0: {}
`
    const base = snapshot('pnpm-lock.yaml', lock)
    const mobile = snapshot('pnpm-lock.yaml', lock.replace('mobile: {specifier: 1', 'mobile: {specifier: 2'))
    assert.equal(webChanged(base, mobile), false)
    const transitive = snapshot('pnpm-lock.yaml', lock.replace('child: 1', 'child: 2'))
    assert.equal(webChanged(mobile, transitive), true)
    const web = snapshot('apps/web/page.tsx', 'website')
    assert.equal(webChanged(transitive, web), true)
    assert.equal(webChanged(web, transitive), true)
    const other = snapshot('README.md', 'unrelated follow-up in a website PR')
    assert.equal(webChanged(web, other), false)
    mkdirSync('.github/workflows', { recursive: true })
    const ci = snapshot('.github/workflows/ci.yml', 'general CI')
    assert.equal(webChanged(other, ci), false)
    const pipeline = snapshot('.github/workflows/web.yml', 'website deployment')
    assert.equal(webChanged(ci, pipeline), true)
  } finally {
    process.chdir(original)
    rmSync(dir, { recursive: true, force: true })
  }
})
