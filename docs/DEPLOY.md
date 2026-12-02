# VPS Deploy — myboon

## Processes managed by PM2

The tracked `ecosystem.config.cjs` holds two groups: apps that are always
registered, and the gated V4 apps, which join the process list only when the
invoking shell sets `MYBOON_V4_RUNTIME_ENABLED=1` (without that flag they are
absent from the list).

### Always-registered apps (the ungated `apps` list)

| Name | Package | Schedule |
|------|---------|---------|
| `myboon-api` | `packages/api` | persistent HTTP server (port 3000) |

The old pipeline (`packages/collectors`) and its apps (`myboon-polymarket-data-engineer`,
`myboon-news-feed-ingestor`, `myboon-feed-v3-research`, `myboon-feed-v3-entity-manager`,
`myboon-editor-draft`, `myboon-publisher`) were deleted in
[#484](https://github.com/b-bhu/myboon/issues/484). If any of them still shows in
`pm2 list` on the VPS, `pm2 delete` it and run `pm2 save`.

### Gated V4 apps (registered only when `MYBOON_V4_RUNTIME_ENABLED=1`)

Each V4 app runs one cycle and exits; PM2 starts it again at the next cron
tick (`cron_restart`, `autorestart` off). Every gate flag defaults to false in
the tracked file, so a plain start/reload never registers or enables them.

| Name | Package | Schedule |
|------|---------|---------|
| `myboon-scout` | `packages/scout-news` | `*/15 * * * *` |
| `myboon-analyst` | `packages/analyst` | `*/30 * * * *` |
| `myboon-entity-manager` | `packages/entity-manager` | `0,45 * * * *` |
| `myboon-entity-manager-retry` | `packages/entity-manager` | `15 20 * * *` |
| `myboon-web-reader` | `packages/web-reader` | `*/15 * * * *` |
| `myboon-latest-updates` | `packages/latest-updates` | `25,55 * * * *` (added in #634; gate off, visibility `dark`) |

The orphan sweeper, entity-catalogue maintenance and classification-shadow services were retired on 6 October 2026. Their dedicated application code and commands are removed. Historical migrations and audit records remain intact. Required live Jev decisions and per-call Hermes process cleanup remain enabled.

PM2 is the source of truth for VPS runtime. `infra/vps/systemd/*` is deprecated and should not be installed for the current Feed pipeline.

---

## Analyst worker (myboon-analyst)

`myboon-analyst` (`packages/analyst`) runs one cycle and exits; PM2 starts it
again at the 30-minute cron tick (`*/30 * * * *`, `autorestart` off). The seven
persistent registrations in the table above are unchanged: like the gated
scout, the analyst joins the process list only when
`MYBOON_V4_RUNTIME_ENABLED=1`, and a plain `pm2 start/reload` of the ecosystem
file never registers it. Secrets (`ANALYST_DATABASE_URL`, `OLLAMA_API_KEY`,
`JEV_API_TOKEN`) come only from the sourced `.env`; they are never set in the
ecosystem file. Config check: `pnpm exec tsx scripts/check-ecosystem.ts`.

A typical run takes ~7.5 min for 20 signals (first prod run, Oct 30, 2026).
The worst case is 20 signals x 4 asks x (primary + fallback) 2 x 20s = 3200s
(~53 min), so a rare slow run is cut short by the next tick. That is safe:
finished signals are already committed (one transaction per save). PM2 runs one process per app and `cron_restart` restarts (kills) rather than
starting a second copy, so runs never overlap. A killed run's signal stays
claimed until its 300s lease expires and is retried with backoff.

```bash
# Go-live (register). Back up the process list BEFORE anything else:
cp ~/.pm2/dump.pm2 ~/.pm2/dump.pm2.bak-$(date +%Y%m%d%H%M)

# From the repo root as the PM2 user. Source the .env silently —
# never echo it; secrets must stay out of history and the ecosystem file:
set -a; . ./.env; set +a
MYBOON_V4_RUNTIME_ENABLED=1 pm2 start ecosystem.config.cjs --only myboon-analyst
pm2 save

# Switch on / off (ANALYST_ENABLED defaults to false; set in the shell,
# never by editing the tracked ecosystem file):
ANALYST_ENABLED=true MYBOON_V4_RUNTIME_ENABLED=1 pm2 restart ecosystem.config.cjs --only myboon-analyst --update-env && pm2 save
ANALYST_ENABLED=false MYBOON_V4_RUNTIME_ENABLED=1 pm2 restart ecosystem.config.cjs --only myboon-analyst --update-env && pm2 save
```

---

## Entity manager (myboon-entity-manager)

`myboon-entity-manager` (`packages/entity-manager`) runs one cycle and exits;
PM2 starts it again at the hourly :00 and :45 ticks (`0,45 * * * *`,
`autorestart` off). Like the gated scout and analyst, it joins the process list
only when `MYBOON_V4_RUNTIME_ENABLED=1`, and a plain `pm2 start/reload` of the
ecosystem file never registers it. Secrets (`ENTITY_MANAGER_DATABASE_URL`,
`OLLAMA_API_KEY`, optional `JEV_API_TOKEN`) come only from the sourced `.env`;
they are never set in the ecosystem file. Config check:
`pnpm exec tsx scripts/check-ecosystem.ts`.

```bash
# Go-live (register). Back up the process list BEFORE anything else:
cp ~/.pm2/dump.pm2 ~/.pm2/dump.pm2.bak-$(date +%Y%m%d%H%M)

# From the repo root as the PM2 user. Source the .env silently —
# never echo it; secrets must stay out of history and the ecosystem file:
set -a; . ./.env; set +a
MYBOON_V4_RUNTIME_ENABLED=1 pm2 start ecosystem.config.cjs --only myboon-entity-manager
pm2 save

# Switch on / off (ENTITY_MANAGER_ENABLED defaults to false; set in the shell,
# never by editing the tracked ecosystem file):
ENTITY_MANAGER_ENABLED=true MYBOON_V4_RUNTIME_ENABLED=1 pm2 restart ecosystem.config.cjs --only myboon-entity-manager --update-env && pm2 save
ENTITY_MANAGER_ENABLED=false MYBOON_V4_RUNTIME_ENABLED=1 pm2 restart ecosystem.config.cjs --only myboon-entity-manager --update-env && pm2 save
```

---

## Latest updates (myboon-latest-updates)

`myboon-latest-updates` (`packages/latest-updates`) runs one cycle and exits;
PM2 starts it again at the :25 and :55 ticks (`25,55 * * * *`, `autorestart`
off). Like the other gated V4 apps, it joins the process list only when
`MYBOON_V4_RUNTIME_ENABLED=1`; a plain `pm2 start/reload` of the ecosystem file
never registers it. Secrets (`LATEST_UPDATES_DATABASE_URL`, `OLLAMA_API_KEY`)
come only from the sourced `.env`; they are never set in the ecosystem file.
Config check: `pnpm exec tsx scripts/check-ecosystem.ts`.

Visibility stays `dark`, the default in the tracked file. Going live
(`LATEST_UPDATES_VISIBILITY=live`) is a separate later step and is not done
here.

```bash
# Go-live (register). Back up the process list BEFORE anything else:
cp ~/.pm2/dump.pm2 ~/.pm2/dump.pm2.bak-$(date +%Y%m%d%H%M)

# From the repo root as the PM2 user. Source the .env silently —
# never echo it; secrets must stay out of history and the ecosystem file:
set -a; . ./.env; set +a
MYBOON_V4_RUNTIME_ENABLED=1 pm2 start ecosystem.config.cjs --only myboon-latest-updates
pm2 save

# Switch on / off (LATEST_UPDATES_ENABLED defaults to false; set in the shell,
# never by editing the tracked ecosystem file):
LATEST_UPDATES_ENABLED=true MYBOON_V4_RUNTIME_ENABLED=1 pm2 restart ecosystem.config.cjs --only myboon-latest-updates --update-env && pm2 save
LATEST_UPDATES_ENABLED=false MYBOON_V4_RUNTIME_ENABLED=1 pm2 restart ecosystem.config.cjs --only myboon-latest-updates --update-env && pm2 save
```

A plain `pm2 start` or `pm2 restart` of `ecosystem.config.cjs` without
`--only` would also revive the legacy `myboon-feed-v3-entity-manager`
registration; always use `--only`.

---

## First-time VPS setup

```bash
# 1. Install PM2 globally
npm install -g pm2

# 2. Clone repo and install deps
git clone <repo> myboon && cd myboon
pnpm install

# 3. Create .env files (never committed)
#    packages/api/.env

# 4. Start all processes
pm2 start ecosystem.config.cjs

# 5. Save process list and enable startup on reboot
pm2 save
pm2 startup   # run the printed command as root/sudo
```

---

## Day-to-day operations

```bash
# Pull latest and reload (zero-downtime for API)
# Apply pending Supabase migrations first when new migrations exist.
# - supabase/migrations/20260818145731_drop_retired_pipeline_tables.sql
#   (removes only retired temporary pipeline tables after the SQLite cutover)
# Currently pending (entity pipeline rebuild):
# - supabase/migrations/20260728_entity_memories_drop_source_marker.sql
#   (safe to apply: every source_marker WRITE was removed in the rebuild;
#   this drops the CHECK-constraint allowance for that memory_type)
infra/vps/deploy.sh

# Or manually:
git pull --ff-only && pnpm install --frozen-lockfile
pnpm --filter @myboon/shared build
pnpm --filter @myboon/tx-parser build
# Remove only retired registrations; reload reviewed apps without deleting API.
pm2 delete myboon-news-researcher 2>/dev/null || true
pm2 delete myboon-polymarket-researcher 2>/dev/null || true
pm2 delete myboon-news-entity-manager 2>/dev/null || true
pm2 delete myboon-polymarket-entity-manager 2>/dev/null || true
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save

# Watch all logs
pm2 logs

# Watch a specific process
pm2 logs myboon-api
pm2 logs myboon-feed-v3-research

# Process status overview
pm2 list

# Interactive monitor (CPU/memory/logs)
pm2 monit

# Restart a single process
pm2 restart myboon-polymarket-data-engineer
pm2 restart myboon-news-feed-ingestor
pm2 restart myboon-feed-v3-research
pm2 restart myboon-feed-v3-entity-manager

# Stop everything
pm2 stop all

# Delete all (nuclear — re-run start after)
pm2 delete all
```

---

## .env reference

Each package loads its own `.env` via `dotenv/config`. PM2 sets `cwd` to the package directory so dotenv finds the right file.

### `packages/api/.env`
```
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
TOKENS_API_KEY=
INTERNAL_DASHBOARD_TOKEN=
INTERNAL_API_KEYS=
INTERNAL_POLYMARKET_CATALOG_WRITE_TOKEN=
PORT=3000
```

### Internal Atlas API (`/internal/atlas`, #958)

Read-only access to the pipeline's tables for Bibhu and the internal bots:
`signals`, `analyst` (decisions), `entities`, `entity-items`,
`latest-updates` and `aliases`. `GET /internal/atlas` lists every resource
with its columns and filters. Every route needs a caller key.

**Keys.** Each caller has its own key and a role, `read` or `write`. Only the
SHA-256 of a key is configured, never the key itself. Bibhu makes and sets keys;
nobody else does:

```bash
KEY=$(openssl rand -base64 48)                 # give this to the caller privately
printf %s "$KEY" | sha256sum | cut -d' ' -f1    # this hash goes in env
```

`INTERNAL_API_KEYS` in `packages/api/.env` holds comma-separated
`name:role:sha256hex` entries, for example
`bibhu:write:<hash>,content-producer:read:<hash>`. Names are 2–40 characters
of `a-z`, `0-9` and `-`. A malformed entry is skipped with a startup warning
naming its position. A duplicate name or key means the whole value is ignored.

The existing `INTERNAL_DASHBOARD_TOKEN` also works as the read-only caller
`shared-bots`. The shared computer's `/home/box/bin/atlas` uses it, until
Bibhu gives each bot its own key.

Responses: no callers configured gives 503, a missing or wrong key gives 401,
and a read key on a write route gives 403. The API logs one line per request,
`[internal] caller=<name> <METHOD> <path> <status>`, without the key or query
values.

**Reading.** On the shared computer:

```bash
atlas resources
atlas entity-items --entity aave --limit 5
atlas signals --since 24h --q governance
atlas analyst --decision ignore --all          # follows pages, at most 20
```

Common flags: `--since`, `--until` (`30m`, `24h`, `7d`, `2w` or ISO),
`--limit` (default 50, max 200), `--cursor`, `--order asc|desc` and `--fields a,b`.
On `signals`, `--q` needs a window of 7 days or less. A non-2xx response
exits 1, and a usage error exits 2. Outside the wrapper, set `MYBOON_API_URL`
and `INTERNAL_API_KEY` and run
`npx --prefix packages/api tsx scripts/atlas-browse.ts <resource> ...` from
the repo root.

**Deploy.** No migration is needed. After merge, pull `main` on the VPS and
restart only the API, keeping `STORIES_SOURCE=atlas`:

```bash
pm2 restart ecosystem.config.cjs --only myboon-api --update-env
```

Then run `git pull` in `/home/box/work/myboon` on the shared computer, and check that
`atlas entity-items --limit 1` exits 0.

**Writing (#959, Part 1).** Named actions only, never open table edits. Each
action changes the rows and appends one row to `atlas.admin_actions` (caller,
action, target, params, reason, the full rows before and after) in one
transaction. Nothing is ever hard-deleted. Only a `write` key can write: the
shared `atlas` wrapper carries the read-only `shared-bots` key, so writes
through it get 403. Bibhu runs writes with his own key:

```bash
export MYBOON_API_URL=... INTERNAL_API_KEY=<Bibhu's write key>
# Edit an entity: only name, summary and show_in_carousel can change.
atlas action edit-entity --slug aave --patch '{"name":"Aave"}' --reason "typo"
# Approve (proposed -> active) or reject (proposed -> retired) a proposed entity.
atlas action review-entity --slug new-thing --verdict approve
# Move an active item onto another active or proposed entity, by that entity's slug.
atlas action move-item --item-id <uuid> --to governance --reason "wrong entity"
# Re-run the analyst on a signal that has no decision yet, or one whose decision
# the entity manager has not touched (em_status none).
atlas action rerun-signal --signal-id <id> --reason "bad take"
# Undo any earlier action by its log id: restores the rows exactly as they were.
atlas action undo --id 42 --reason "wrong entity"
```

HTTP: `POST /internal/atlas/actions/edit-entity` `{slug, patch, reason?}`,
`POST /internal/atlas/actions/review-entity` `{slug, verdict, reason?}`,
`POST /internal/atlas/actions/move-item` `{item_id, to, reason?}`,
`POST /internal/atlas/actions/rerun-signal` `{signal_id, reason?}`,
`POST /internal/atlas/actions/<id>/undo` `{reason?}`. `signal_id` is a
non-empty string of at most 200 characters. Bodies are JSON, at most
16 KB; `reason` is at most 500 characters. A success returns the log row.
Bad input gives 400, an unknown entity, signal or action id 404, and a broken
rule 409 with the reason (the entity is not `proposed`; the item is not
`active` or the target is not `active`/`proposed` or already has that
`signal_id`; the signal is deleted, currently claimed, or has entity work
already done — its decision is not `none`; the action is already undone or is
itself an undo; a row changed since the action, so nothing was undone).
Undo restores every column except `updated_at`, which records the undo time.
Undoing a re-run is special: it refuses a currently claimed signal and any
entity work beyond the analyst's own (a decision not at `none`/`pending`, or
entity items for the signal, or a decision that appeared after a re-run that
logged none), and otherwise restores the signal and its logged decision even
if the analyst has since picked the signal up again.
Merge (#979) comes in a later part of #961 and returns 404 until then.

**Reading the log.** Any key:

```bash
atlas actions                                   # newest first
atlas actions --caller bibhu --action edit_entity
atlas actions --undone false                    # actions still in effect
```

`undone_by` on each row is the id of the undo that reversed it, or null.

**Migration gate.** Writes need migration
`supabase/migrations/20261201053000_atlas_admin_actions.sql` (rollback:
`supabase/rollbacks/20261201053000_atlas_admin_actions.down.sql`), moving
items additionally needs
`supabase/migrations/20261202113000_atlas_admin_move_item.sql` (rollback:
`supabase/rollbacks/20261202113000_atlas_admin_move_item.down.sql`), and
re-running signals additionally needs
`supabase/migrations/20261202120000_atlas_admin_rerun_signal.sql` (rollback:
`supabase/rollbacks/20261202120000_atlas_admin_rerun_signal.down.sql`), each
applied on top of the ones before it. Each goes to production only after
Bibhu's explicit yes on its issue, in this order: DB Guy reviews the migration
and rollback on the PR; apply and roll back on a throwaway local database and
paste the output on the PR; back up `atlas.entities` (for moves,
`atlas.entity_items`; for re-runs, `atlas.signals` and `atlas.decisions`);
apply to production; keep the tested rollback ready.
Then Bibhu adds his `write` key hash to `INTERNAL_API_KEYS` himself, and the API is
restarted with the `--only myboon-api --update-env` command above. Until the
migration is applied, write calls return 502 and change nothing.

### Internal dashboard web environment

The public web deployment may host
`/internal/polymarket`, but this route is not public data. Configure these
values in the deployment provider's private
environment-variable store only. Do not add secret values to source files,
GitHub issues, CI logs, or browser-accessible `NEXT_PUBLIC_*` variables.

```text
INTERNAL_DASHBOARD_TOKEN=
INTERNAL_DASHBOARD_SESSION_SECRET=
INTERNAL_DASHBOARD_AUTH_BYPASS=0
INTERNAL_POLYMARKET_CATALOG_WRITE_TOKEN=
INTERNAL_API_BASE_URL=https://internal-api.example.com
```

Use the same `INTERNAL_DASHBOARD_TOKEN` for the API and web deployments. Use a
separate `INTERNAL_POLYMARKET_CATALOG_WRITE_TOKEN` for catalog draft and
publish operations. Configure write tokens only on the API and web server.
Generate all secrets independently with at least 32 random bytes, for example:

```bash
openssl rand -base64 48
```

For local UI development only, `INTERNAL_DASHBOARD_AUTH_BYPASS=1` skips the web
dashboard login/session prompt. The bypass is ignored when `NODE_ENV=production`
and never disables API read or write credentials. Keep it unset or `0` in every
deployed environment.

`INTERNAL_API_BASE_URL` is server-to-server only. Keep the API on a private
network or allow it only from the web deployment where the platform supports
network allowlists. The browser must never call the API host directly.

Before deploying the API, apply pending migrations, including the Polymarket
catalog tables and draft/publish RPCs:

```bash
pnpm dlx supabase db push
```

---

## Smoke test (after deploy)

```bash
curl http://localhost:3000/health
# {"status":"ok"}

pnpm --filter @myboon/api smoke
```
