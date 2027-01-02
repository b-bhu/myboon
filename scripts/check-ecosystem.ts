/**
 * #391 PM2 ecosystem guard for the gated V4 apps.
 *
 * Verifies, with MYBOON_V4_RUNTIME_ENABLED=1 forced on:
 *  - the gated V4 apps (myboon-scout, myboon-analyst, myboon-entity-manager,
 *    myboon-entity-manager-retry, myboon-web-reader, myboon-latest-updates)
 *    are registered, with their cwd and entry points present on disk;
 *  - the myboon-analyst env block covers every non-secret config key that
 *    packages/analyst/src/config.ts reads optionally, plus ANALYST_ENABLED;
 *  - the myboon-entity-manager env block declares ENTITY_MANAGER_ENABLED (#593).
 *  - Latest stays scheduled until both Story writer cutover flags are on.
 *  - Entity Manager markets and editorial assets default on and respect
 *    shell overrides when the tracked PM2 configuration is reloaded.
 *  - #702: myboon-calendar-releases is registered in the MAIN apps list (also
 *    present with the V4 gate off), with its cwd and entry file on disk,
 *    cron_restart '0 21 * * *' and autorestart false, and it declares
 *    CALENDAR_RELEASES_ENABLED (default 'false' when the shell is silent,
 *    follows the shell when it sets it).
 *  - #707: the calendar releases entry reads its Supabase TLS CA from
 *    packages/api/certs/supabase-prod-ca-2021.crt (a byte-for-byte copy of the
 *    entity-manager CA): the file exists and run-releases.ts references it.
 *
 * Run:  pnpm exec tsx scripts/check-ecosystem.ts
 *
 * Prints one line per failure and exits 1. Never prints environment values —
 * only key names and paths.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

type EcosystemApp = {
  name: string;
  script?: string;
  cwd?: string;
  /** #702 daily cron restart (e.g. '0 21 * * *'). */
  cron_restart?: string;
  /** #702 the calendar releases app runs once per day, then exits. */
  autorestart?: boolean;
  env?: Record<string, string | undefined>;
};

const V4_NAMES = [
  'myboon-scout',
  'myboon-analyst',
  'myboon-entity-manager',
  'myboon-entity-manager-retry',
  'myboon-web-reader',
  'myboon-latest-updates',
];
const ANALYST_NAME = 'myboon-analyst';
const ENTITY_MANAGER_NAME = 'myboon-entity-manager';
const LATEST_UPDATES_NAME = 'myboon-latest-updates';
// #702 the calendar releases app lives in the main apps list, not the gated
// V4 list, and the gate flag must be persisted in the tracked env.
const CALENDAR_RELEASES_NAME = 'myboon-calendar-releases';
const CALENDAR_RELEASES_FLAG_KEY = 'CALENDAR_RELEASES_ENABLED';
const API_NAME = 'myboon-api';
const ENTITY_PASS_FLAGS = ['ENTITY_MANAGER_MARKETS_ENABLED', 'ENTITY_MANAGER_ASSETS_ENABLED'];
// requireString keys in config.ts; they must never sit in the tracked env.
const ANALYST_SECRET_KEYS = ['ANALYST_DATABASE_URL', 'OLLAMA_API_KEY', 'JEV_API_TOKEN'];
const ANALYST_CONFIG_PATH = path.join(here(), '..', 'packages', 'analyst', 'src', 'config.ts');
// #707 the calendar releases entry must read its Supabase TLS CA from
// packages/api/certs/ (a byte-for-byte copy of the entity-manager CA): a
// missing CA file would ENOENT every non-localhost run before it connected.
const CALENDAR_CERT_PATH = path.join(here(), '..', 'packages', 'api', 'certs', 'supabase-prod-ca-2021.crt');
const RUN_RELEASES_PATH = path.join(here(), '..', 'packages', 'api', 'src', 'calendar', 'run-releases.ts');

function here(): string {
  const entry = process.argv[1];
  if (!entry) {
    console.error('ecosystem check failed: cannot resolve script directory (no process.argv[1])');
    process.exit(1);
  }
  return path.dirname(fs.realpathSync(entry));
}

function main(): void {
  const failures: string[] = [];

  process.env.MYBOON_V4_RUNTIME_ENABLED = '1';
  // Check the pre-cutover defaults even on a host that has already retired Latest.
  delete process.env.ENTITY_MANAGER_STORY_EDITOR;
  delete process.env.LATEST_UPDATES_RETIRE_WRITES;
  delete process.env.FEED_ITEM_EDITOR_ENABLED;
  delete process.env.LATEST_UPDATES_ENABLED;
  // Resolve the .cjs from this script's directory so the check follows the
  // checkout it lives in, not the caller's cwd.
  const require = createRequire(path.join(here(), 'check-ecosystem.ts'));
  const config = require('../ecosystem.config.cjs') as { apps?: EcosystemApp[] };
  const apps = Array.isArray(config?.apps) ? config.apps : [];

  for (const name of V4_NAMES) {
    const app = apps.find((candidate) => candidate.name === name);
    if (!app) {
      failures.push(`${name}: missing from ecosystem apps`);
      continue;
    }
    const cwd = app.cwd ?? '';
    if (!fs.existsSync(cwd)) {
      failures.push(`${name}: cwd does not exist: ${cwd}`);
      continue;
    }
    const scriptPath = path.join(cwd, app.script ?? '');
    if (!fs.existsSync(scriptPath)) {
      failures.push(`${name}: script does not exist: ${scriptPath}`);
    }
  }

  const configText = fs.readFileSync(ANALYST_CONFIG_PATH, 'utf8');
  const keys = new Set<string>();
  for (const match of configText.matchAll(/(?:optionalString|optionalPositiveInt)\(\s*env,\s*'([A-Za-z0-9_]+)'/g)) {
    keys.add(match[1]);
  }
  for (const match of configText.matchAll(/env\['([A-Za-z0-9_]+)'\]/g)) {
    keys.add(match[1]);
  }
  const analystKeys = [...keys].filter((key) => !ANALYST_SECRET_KEYS.includes(key)).sort();

  if (analystKeys.length === 0) {
    failures.push('packages/analyst/src/config.ts: no optional config keys extracted');
  }

  const analystApp = apps.find((candidate) => candidate.name === ANALYST_NAME);
  if (analystApp) {
    const analystEnv = analystApp.env ?? {};
    for (const key of analystKeys) {
      if (analystEnv[key] === undefined) {
        failures.push(`${ANALYST_NAME} env: missing ${key}`);
      }
    }
    if (analystEnv['ANALYST_ENABLED'] === undefined) {
      failures.push(`${ANALYST_NAME} env: missing ANALYST_ENABLED`);
    }
  }

  // #593 the entity manager: the gate flag must be declared in the tracked
  // env (same style as the ANALYST_ENABLED check). Secrets stay out of this file.
  const entityManagerApp = apps.find((candidate) => candidate.name === ENTITY_MANAGER_NAME);
  if (entityManagerApp) {
    const entityManagerEnv = entityManagerApp.env ?? {};
    if (entityManagerEnv['ENTITY_MANAGER_ENABLED'] === undefined) {
      failures.push(`${ENTITY_MANAGER_NAME} env: missing ENTITY_MANAGER_ENABLED`);
    }
    for (const key of ENTITY_PASS_FLAGS) {
      if (entityManagerEnv[key] === undefined) failures.push(`${ENTITY_MANAGER_NAME} env: missing ${key}`);
    }
  }

  // The legacy path remains registered but neither writer starts by default.
  const latestUpdatesApp = apps.find((candidate) => candidate.name === LATEST_UPDATES_NAME);
  if (latestUpdatesApp) {
    const latestUpdatesEnv = latestUpdatesApp.env ?? {};
    for (const key of ['LATEST_UPDATES_ENABLED', 'ENTITY_MANAGER_STORY_EDITOR', 'LATEST_UPDATES_RETIRE_WRITES', 'FEED_ITEM_EDITOR_ENABLED']) {
      if (latestUpdatesEnv[key] !== 'false') failures.push(`${LATEST_UPDATES_NAME} env: unexpected default for ${key}`);
    }
  }

  // #695 persistence values: clear the require cache and re-require the file
  // twice — once with the keys unset in the shell (the blocks must keep their
  // safe defaults) and once with each key overridden (the blocks must follow
  // the override so `pm2 restart --update-env` can still switch them).
  // Failure lines name keys only; no environment values are printed.
  const appsOf = (reloaded: { apps?: EcosystemApp[] }): EcosystemApp[] =>
    Array.isArray(reloaded?.apps) ? reloaded.apps : [];
  const envOf = (apps: EcosystemApp[], name: string): Record<string, string | undefined> =>
    apps.find((candidate) => candidate.name === name)?.env ?? {};
  const reloadEcosystem = (): EcosystemApp[] => {
    delete require.cache[require.resolve('../ecosystem.config.cjs')];
    return appsOf(require('../ecosystem.config.cjs') as { apps?: EcosystemApp[] });
  };

  // Re-evaluate the actual PM2 file through mixed operation, full retirement
  // and rollback. Even an explicitly enabled legacy job must disappear on cutover.
  process.env.LATEST_UPDATES_ENABLED = 'true';
  process.env.FEED_ITEM_EDITOR_ENABLED = 'true';
  for (const [editor, retire, scheduled] of [
    ['true', 'false', true],
    ['true', 'true', false],
    ['false', 'true', true],
    ['false', 'false', true],
  ] as const) {
    process.env.ENTITY_MANAGER_STORY_EDITOR = editor;
    process.env.LATEST_UPDATES_RETIRE_WRITES = retire;
    const current = reloadEcosystem();
    const expected = apps.filter(app => scheduled || app.name !== LATEST_UPDATES_NAME);
    if (current.map(app => app.name).join() !== expected.map(app => app.name).join()) {
      failures.push('Unexpected PM2 process list during Story writer cutover');
    }
    for (const name of [ENTITY_MANAGER_NAME, 'myboon-entity-manager-retry']) {
      if (envOf(apps, name).ENTITY_MANAGER_STORY_EDITOR !== 'false' ||
          envOf(current, name).ENTITY_MANAGER_STORY_EDITOR !== editor) {
        failures.push(`${name}: missing Story writer setting`);
      }
    }
    if (scheduled) {
      const latest = current.find(app => app.name === LATEST_UPDATES_NAME);
      if (latest?.cron_restart !== '25,55 * * * *' || latest.autorestart !== false ||
          latest.env?.ENTITY_MANAGER_STORY_EDITOR !== editor || latest.env.LATEST_UPDATES_RETIRE_WRITES !== retire ||
          latest.env.LATEST_UPDATES_ENABLED !== 'true' || latest.env.FEED_ITEM_EDITOR_ENABLED !== 'true') {
        failures.push(`${LATEST_UPDATES_NAME}: unexpected schedule or writer settings`);
      }
    }
  }
  delete process.env.ENTITY_MANAGER_STORY_EDITOR;
  delete process.env.LATEST_UPDATES_RETIRE_WRITES;
  delete process.env.FEED_ITEM_EDITOR_ENABLED;
  delete process.env.LATEST_UPDATES_ENABLED;

  // #702 the calendar releases app belongs to the main list, not the gated
  // V4 list: with MYBOON_V4_RUNTIME_ENABLED deleted it must still be there.
  // (The checks above forced the gate on, so this separate reload is the proof.)
  delete process.env.MYBOON_V4_RUNTIME_ENABLED;
  const ungatedApps = reloadEcosystem();
  if (ungatedApps.some(app => V4_NAMES.includes(app.name))) {
    failures.push('V4 runtime disabled but a pipeline worker is still scheduled');
  }
  process.env.MYBOON_V4_RUNTIME_ENABLED = '1';
  const calendarReleasesApp = ungatedApps.find((candidate) => candidate.name === CALENDAR_RELEASES_NAME);
  if (!calendarReleasesApp) {
    failures.push(`${CALENDAR_RELEASES_NAME}: missing from the main apps list (registered only under MYBOON_V4_RUNTIME_ENABLED=1)`);
  } else {
    const calendarCwd = calendarReleasesApp.cwd ?? '';
    if (!fs.existsSync(calendarCwd)) {
      failures.push(`${CALENDAR_RELEASES_NAME}: cwd does not exist: ${calendarCwd}`);
    } else {
      const calendarScript = path.join(calendarCwd, calendarReleasesApp.script ?? '');
      if (!fs.existsSync(calendarScript)) {
        failures.push(`${CALENDAR_RELEASES_NAME}: script does not exist: ${calendarScript}`);
      }
    }
    if (calendarReleasesApp.cron_restart !== '0 21 * * *') {
      failures.push(`${CALENDAR_RELEASES_NAME}: cron_restart must be '0 21 * * *'`);
    }
    if (calendarReleasesApp.autorestart !== false) {
      failures.push(`${CALENDAR_RELEASES_NAME}: must run once per day (autorestart: false)`);
    }
    if (calendarReleasesApp.env?.[CALENDAR_RELEASES_FLAG_KEY] === undefined) {
      failures.push(`${CALENDAR_RELEASES_NAME} env: missing ${CALENDAR_RELEASES_FLAG_KEY}`);
    }
  }

  // #707: the CA file and the entry's reference to it are checkout checks, so
  // they run regardless of the PM2 registration above.
  if (!fs.existsSync(CALENDAR_CERT_PATH)) {
    failures.push(`${CALENDAR_RELEASES_NAME}: Supabase TLS CA missing: packages/api/certs/supabase-prod-ca-2021.crt`);
  }
  const runReleasesSource = fs.existsSync(RUN_RELEASES_PATH) ? fs.readFileSync(RUN_RELEASES_PATH, 'utf8') : '';
  if (!runReleasesSource.includes('certs/supabase-prod-ca-2021.crt')) {
    failures.push(`${CALENDAR_RELEASES_NAME}: src/calendar/run-releases.ts must reference certs/supabase-prod-ca-2021.crt`);
  }

  for (const key of ENTITY_PASS_FLAGS) delete process.env[key];
  delete process.env[CALENDAR_RELEASES_FLAG_KEY];
  const defaultApps = reloadEcosystem();
  for (const key of ENTITY_PASS_FLAGS) {
    if (envOf(defaultApps, ENTITY_MANAGER_NAME)[key] !== 'true') {
      failures.push(`${ENTITY_MANAGER_NAME} env: ${key} must default to 'true' when the shell does not set it`);
    }
  }
  if (envOf(defaultApps, CALENDAR_RELEASES_NAME)[CALENDAR_RELEASES_FLAG_KEY] !== 'false') {
    failures.push(`${CALENDAR_RELEASES_NAME} env: ${CALENDAR_RELEASES_FLAG_KEY} must default to 'false' when the shell does not set it`);
  }

  for (const key of ENTITY_PASS_FLAGS) process.env[key] = 'false';
  process.env[CALENDAR_RELEASES_FLAG_KEY] = 'true';
  const overrideApps = reloadEcosystem();
  for (const key of ENTITY_PASS_FLAGS) {
    if (envOf(overrideApps, ENTITY_MANAGER_NAME)[key] !== 'false') {
      failures.push(`${ENTITY_MANAGER_NAME} env: ${key} must follow the shell override`);
    }
  }
  if (envOf(overrideApps, CALENDAR_RELEASES_NAME)[CALENDAR_RELEASES_FLAG_KEY] !== 'true') {
    failures.push(`${CALENDAR_RELEASES_NAME} env: ${CALENDAR_RELEASES_FLAG_KEY} must follow the shell override`);
  }

  // Leave the process clean with the keys unset and the file reloaded.
  for (const key of ENTITY_PASS_FLAGS) delete process.env[key];
  delete process.env[CALENDAR_RELEASES_FLAG_KEY];
  reloadEcosystem();

  if (failures.length > 0) {
    for (const failure of failures) console.error(`ecosystem check failed: ${failure}`);
    process.exit(1);
  }

  console.log(`ecosystem check ok: ${apps.length} apps, analyst keys: ${analystKeys.join(', ')}`);
}

main();
