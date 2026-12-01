/**
 * Entry point for /home/box/bin/atlas (#958): `atlas <resource> [--key value ...] [--all]`,
 * and (#959) `atlas action <name> --key value ...` for writes with a `write` key.
 * The logic and its tests live in packages/api/src/internal/atlas-cli.ts.
 */
import { runCli } from '../packages/api/src/internal/atlas-cli.ts'

void runCli(process.argv.slice(2), process.env, {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
}).then((code) => { process.exitCode = code })
