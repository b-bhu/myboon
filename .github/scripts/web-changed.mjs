import { execFileSync, execSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
const read = (ref, path) => git('show', ref + ':' + path)

// Compare pnpm's actual web dependency tree, including transitive resolutions.
// Use the same directory for both refs because pnpm includes absolute paths.
function webDependencies(ref, dir) {
  for (const path of ['package.json', 'apps/web/package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml']) {
    writeFileSync(join(dir, path), read(ref, path))
  }
  const result = execSync('pnpm --filter @myboon/web list --lockfile-only --depth Infinity --json', {
    cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  })
  const [web] = JSON.parse(result)
  if (!web?.dependencies?.next) throw new Error('Could not resolve the web dependency tree')
  return web
}

function buildSettings(ref) {
  const { packageManager, engines } = JSON.parse(read(ref, 'package.json'))
  return { packageManager, engines }
}

export function webChanged(base, head) {
  const paths = git('diff', '--name-only', '--no-renames', '-z', base, head, '--').split('\0')
  if (paths.some(path => path.startsWith('apps/web/') || path === '.github/workflows/web.yml')) return true
  if (paths.includes('package.json') && !isDeepStrictEqual(buildSettings(base), buildSettings(head))) return true
  if (!paths.includes('pnpm-lock.yaml')) return false

  const dir = mkdtempSync(join(tmpdir(), 'myboon-web-'))
  try {
    mkdirSync(join(dir, 'apps/web'), { recursive: true })
    return !isDeepStrictEqual(webDependencies(base, dir), webDependencies(head, dir))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
