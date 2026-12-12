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
# Re-run the analyst on a signal the entity manager has not touched yet (#978).
atlas action rerun-signal --signal-id <id> --reason "analyst missed it"
# Merge a duplicate into another entity of the same type; the loser is retired (#979).
atlas action merge-entities --winner aave --loser aave-old --reason "duplicate"
# Create an entity (with its aliases); it goes in as active and is not undoable (#1198).
atlas action create-entity --slug acme-labs --name "Acme Labs" --type organization --aliases "Acme,Acme Inc" --reason "new fund"
# Undo any earlier action by its log id: restores the rows exactly as they were.
atlas action undo --id 42 --reason "wrong entity"
```

HTTP: `POST /internal/atlas/actions/edit-entity` `{slug, patch, reason?}`,
`POST /internal/atlas/actions/review-entity` `{slug, verdict, reason?}`,
`POST /internal/atlas/actions/move-item` `{item_id, to, reason?}`,
`POST /internal/atlas/actions/rerun-signal` `{signal_id, reason?}`,
`POST /internal/atlas/actions/merge-entities` `{winner, loser, reason?}`,
`POST /internal/atlas/actions/create-entity` `{slug, name, type, summary?, aliases?, reason?}`,
`POST /internal/atlas/actions/<id>/undo` `{reason?}`. Bodies are JSON, at most
16 KB; `reason` is at most 500 characters. A success returns the log row.
Bad input gives 400, an unknown entity, signal or action id 404, and a broken rule 409
with the reason (the entity is not `proposed`; the item is not `active` or the
target is not `active`/`proposed` or already has that `signal_id`; the signal
has entity work already, is deleted or is claimed; the two entities are the same
or of different types, or either entity is `retired`; on create-entity, the slug
already exists or a name or alias normalises to one another entity of that type
holds — the answer is to merge, not to create; the action
is already undone or is itself an undo; a row changed since the action, so nothing
was undone).
Undo restores every column except `updated_at`, which records the undo time.

**Re-run (#978).** `rerun-signal` puts a signal back to `received` (attempts 0,
error and claim cleared), so the analyst claims it on its next run. It works
only while the signal has no decision or a decision with `em_status` `none`;
the decision row is never changed. Undoing a re-run restores the signal, and
the logged decision if one existed, to their before rows. Undo is refused (409)
when the decision has moved past `none`/`pending`, when entity items exist for
the signal, when the signal is claimed now, or when a decision appeared after a
re-run that found none.

**Merge (#979).** `merge-entities` retires the loser and moves its rows to the
winner. Both must be the same type. The winner may be `active` or `proposed`.
Active items move to the winner. An item whose signal the winner already has
stays on the loser as a tombstone (`merged`) that points at the winner's item.
Aliases move to the winner with their ids. Context rows move unless the winner
already has that signal; those stay on the loser unchanged. Stories (open and
closed) move to the winner with their ids. The winner's
`aliases` gains the loser's name and aliases, skipping values it already has.
`entity_markets`, `latest_updates`, `latest_update_runs` and `event_releases`
stay on the loser, and their counts are in `params.left_on_loser`. Undo is the
existing generic undo: it restores every changed row, and is refused (409) if
any of them changed since.

**Create (#1198).** `create-entity` inserts one entity with status `active`
(creating it is the approval), `show_in_carousel` false, `entity_reviewed_at`
stamped, and its alias rows: one for the name and one per alias. Duplicates
inside the request collapse by normalised form, and the name is not repeated in
the entity's `aliases` array. At most 10 aliases of 1 to 200 characters; the
name is 1 to 200 characters after trim; the summary is at most 1000 characters.
A name or alias that an existing entity of the same type already normalises to
is refused — the answer is to merge, not to create. The log row's `before` is
empty, so a create is not undoable: a mistaken entity is fixed with
`edit-entity` or `merge-entities`.

**Reading the log.** Any key:

```bash
atlas actions                                   # newest first
atlas actions --caller bibhu --action edit_entity
atlas actions --undone false                    # actions still in effect
```

`undone_by` on each row is the id of the undo that reversed it, or null.

**Migration gate.** Writes need migration
`supabase/migrations/20261201053000_atlas_admin_actions.sql` (rollback:
`supabase/rollbacks/20261201053000_atlas_admin_actions.down.sql`), and moving
items additionally needs
`supabase/migrations/20261202113000_atlas_admin_move_item.sql` (rollback:
`supabase/rollbacks/20261202113000_atlas_admin_move_item.down.sql`), and
re-running a signal additionally needs
`supabase/migrations/20261202130000_atlas_admin_rerun_signal.sql` (rollback:
`supabase/rollbacks/20261202130000_atlas_admin_rerun_signal.down.sql`), applied
on top of the Part 1 and move-item migrations. That one also changes what the
analyst may write: `analyst_worker` gets an update grant on its own decision
columns and an UPDATE policy limited to `em_status` `none` rows. Merging
entities additionally needs
`supabase/migrations/20261202140000_atlas_admin_merge_entities.sql` (rollback:
`supabase/rollbacks/20261202140000_atlas_admin_merge_entities.down.sql`), applied
last, and creating entities additionally needs
`supabase/migrations/20261212000000_atlas_admin_create_entity.sql` (rollback:
`supabase/rollbacks/20261212000000_atlas_admin_create_entity.down.sql`), applied
after the merge migration (it also widens the log's `action` check by one value).
Each goes to production only after Bibhu's explicit yes on its issue, in
this order: DB Guy reviews the migration and rollback on the PR; apply and roll
back on a throwaway local database and paste the output on the PR; back up
`atlas.entities` (for moves, back up `atlas.entity_items`; for re-runs, back up
`atlas.signals` and `atlas.decisions`; for merges, back up `atlas.entities`,
`atlas.entity_items`, `atlas.entity_aliases` and `atlas.entity_context`; for
creates, back up `atlas.entities` and `atlas.entity_aliases`); apply
to production; keep the tested rollback ready.
Then Bibhu adds his `write` key hash to `INTERNAL_API_KEYS` himself, and the API is
restarted with the `--only myboon-api --update-env` command above. Until the
migration is applied, write calls return 502 and change nothing.

### Daily vibes report (content producer)

`scripts/atlas-daily-report.ts` reads one IST day from the internal Atlas read
API and writes a short report the content producer can read before it starts.
It only sends `GET` requests, so a `read` key is enough, and a write key is
never needed. It writes nothing to the database and changes no API route. Code
and tests: `packages/api/src/internal/atlas-daily-report.ts` (run by the api CI
job).

```bash
# from the repo root, with the env below set
npx --prefix packages/api tsx scripts/atlas-daily-report.ts                    # yesterday (IST)
npx --prefix packages/api tsx scripts/atlas-daily-report.ts --date 2026-12-01  # one named day, safe to rerun
npx --prefix packages/api tsx scripts/atlas-daily-report.ts --dry-run          # print the markdown, write nothing
```

**Env.** Keep it in the job's own file outside the repo (for example
`/home/ubuntu/secrets/atlas-report.env`, mode 600), never in the API's `.env`.

| Variable | Needed | Meaning |
| --- | --- | --- |
| `ATLAS_REPORT_KEY` | yes | A `read` key for `/internal/atlas`. Best is its own caller, for example `atlas-report:read:<sha256hex>` in `INTERNAL_API_KEYS` (Bibhu makes it, see Keys above). Until then the shared `shared-bots` token works, since it is read-only. Never a write key. |
| `MYBOON_API_URL` | no | API base URL. Default `http://localhost:3000`, the API's own default `PORT`. |
| `ATLAS_REPORT_OUT_DIR` | no | Output folder, default `~/shared/atlas-daily` (on the VPS `/home/ubuntu/shared/atlas-daily`). Created if missing. `--out-dir` overrides it. |

**What it covers.** The day is 00:00 to 24:00 IST (`--date`, default yesterday).
It pages every list (200 rows a page, one request at a time, 4 tries with
backoff on 429/5xx or a dropped connection) and keeps nothing partial: on any
API failure it logs a plain message (never the key), writes no file and exits 1.
Exit 2 means bad flags or env.

**Output.** `<OUT_DIR>/<YYYY-MM-DD>.json` and `<YYYY-MM-DD>.md`, each written to
a temp file and renamed, so a reader never sees half a file. The `.json` is
written first: when the `.md` for a day exists, the `.json` is complete.
Rerunning a day overwrites the same two files. Old days are not deleted.

- `.md`: totals, top 10 entities by new signals with change against the day
  before (rising, cooling, steady or new), latest updates published, example
  signal headlines, and a short "Data gaps" list.
- `.json`: the same data with `schema_version` (now `1`) and `kind:
  "atlas-daily-report"`. A change that removes or renames a field raises the
  version. Fields: `date`, `window{start,end}` (UTC ISO), `generated_at`,
  `totals{signals,decisions,entity_items,latest_updates,new_entities}`,
  `top_entities[]`, `latest_updates[]`, `example_signals[]`, `new_entities[]`,
  `data_gaps[]`.

An entity's count is the number of distinct signals the analyst kept that name
it. Rising is at least 1.5 times the day before and at least 2 more; cooling is
at most two thirds and at least 2 fewer; new means none the day before.

**Schedule (systems manager, after merge).** Run it daily at 07:00 IST so the
content producer's routine finds yesterday's files. The VPS clock is UTC, so
07:00 IST is 01:30 UTC:

```
30 1 * * * cd /home/ubuntu/myboon && set -a && . /home/ubuntu/secrets/atlas-report.env && set +a && npx --prefix packages/api tsx scripts/atlas-daily-report.ts >> /home/ubuntu/logs/atlas-daily-report.log 2>&1
```

No deploy or API restart is needed, only `git pull` on the VPS. Check it with a
`--dry-run`, then a real run, then `ls` the output folder. A missing file for
yesterday after 07:15 IST means the job failed; the log says why.

### x402 paid API (`/x402/v1`, #988)

Off unless `X402_ENABLED=true`. When it is on, `GET /x402/v1` lists the Atlas
resources for sale (`entities`, `entity-items`, `latest-updates`, `analyst`) for
free, and each `GET /x402/v1/<resource>` takes one USDC payment on Solana devnet.
With the flag off, `/x402/v1` is a plain 404 and none of these variables is read.

| Variable | Default | Meaning |
| --- | --- | --- |
| `X402_ENABLED` | off | Only the exact value `true` turns the paid API on. |
| `X402_PAY_TO` | none (required when on) | Public Solana address that receives payments. Never a private key. |
| `X402_NETWORK` | `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1` (devnet) | Network the payment must use. |
| `X402_FACILITATOR_URL` | `https://x402.org/facilitator` | Service that verifies and settles payments. |
| `X402_PRICE_USD` | `0.01` | Fallback price per paid call, for a resource with no entry in `packages/api/src/x402/pricing.ts`. |
| `X402_BAZAAR_ENABLED` | off | Only the exact value `true` declares the x402 Bazaar discovery extension on each paid route. Nothing is listed while it is off. |

If the flag is on but `X402_PAY_TO` is missing or not a valid address, the API
logs one warning, keeps running, and `/x402/v1` stays a 404.

**Prices (#990).** Each resource's price and description live in
`packages/api/src/x402/pricing.ts`. Today every resource is $0.01:

| Resource | Price per call |
| --- | --- |
| `entities` | $0.01 |
| `entity-items` | $0.01 |
| `latest-updates` | $0.01 |
| `analyst` | $0.01 |

A table price that is zero, negative or not a number is a code error, not a
setting: the API logs one warning at startup, that resource is not sold (its path
is a 404) and the other resources keep working.

**Free agent pages.** These need no payment and write no log line:
`GET /x402/v1` (the menu: prices, network, asset, pay-to and an example URL for
each resource), `GET /x402/v1/guide.md` (the plain-text guide for agents, with the
live origin, network and prices filled in) and `GET /x402/v1/openapi.json` (OpenAPI
3.1, generated from the same table). The origin in these pages is the origin of
the request that reached the API process.

**Listing (pay-skills and Bazaar).** `docs/modules/x402/pay-skills/PAY.md` is the
ready-to-submit pay-skills entry, and `docs/modules/x402/pay-skills/openapi.json`
beside it is a snapshot. Regenerate the snapshot after any price or resource change:

```
pnpm --filter @myboon/api x402:openapi
```

Submitting the PAY.md entry to pay-skills is not done yet: pay-skills lists only
endpoints that take mainnet payments.

**Going from devnet to mainnet.** This section does not do any of these steps.
Each one needs Bibhu's yes (#986 D6) and a CTO-approved VPS change first:

1. Set up a mainnet facilitator account and key (for example Coinbase CDP). `X402_FACILITATOR_URL` then points at it.
2. Make sure `X402_PAY_TO` has a USDC token account on mainnet (USDC mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
3. Set `X402_NETWORK=solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` (mainnet). The menu, guide and OpenAPI follow it.
4. Only then submit `PAY.md` to pay-skills, and set `X402_BAZAAR_ENABLED=true` if the Bazaar listing is wanted.

**One-time setup for the pay-to wallet.** The facilitator rejects every payment
until the pay-to address has a USDC token account on the network. Create it once,
before the flag is switched on. For devnet, from a machine with the Solana CLI and
a funded wallet (rent is about 0.002 SOL):

```
spl-token create-account 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU --owner <X402_PAY_TO> --url devnet
spl-token accounts --owner <X402_PAY_TO> --url devnet
```

The second command should list the USDC account. The request logger skips `/x402/` paths, so buyer query values stay out of the
shared request log. The x402 lines below are the only record of these calls.
Switching the flag on in production needs its own approval (#986 D6); this section
does not change the VPS environment.

**Logs and usage (#991).** Each call to a paid resource writes one line to the API's
PM2 out log (default `~/.pm2/logs/myboon-api-out.log`), with PM2's date in front.
No line holds a query value, a header, a payment payload or a key.

```
[x402] paid resource=entities amount_usd=0.01 network=solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1 payer=<address> tx=<signature> rows=50 ms=12
[x402] unpaid resource=entities reason=missing
[x402] failed resource=entities status=400
```

- `paid`: the payment settled and the data was sent. `rows` is how many items came back; `ms` is how long the read took.
- `unpaid`: a 402 was sent. `reason=missing` means the call had no payment (a price probe). `reason=invalid` means a payment was sent but was malformed or refused.
- `failed`: a payment was sent but the read failed (4xx or 5xx), so nothing was charged.

Add up a date range with:

```
pnpm --filter @myboon/api x402:usage -- ~/.pm2/logs/myboon-api-out.log --from 2026-12-01 --to 2026-12-02
```

It prints, per resource and in total, the paid count, the USD sum, the number of
distinct payers, and the unpaid and failed counts. `--from` and `--to` are inclusive
and match the date PM2 wrote on each line (the VPS clock). Without them the whole
file counts. Rotated log files are separate files: pass each one you need.

**Try it on devnet.** `x402:pay` is an agent-style client: it reads the free menu,
prints the price, pays once, and prints the data and the settlement transaction.
It needs a running API with the flag on.

1. Get a devnet wallet. Fund it with devnet SOL at faucet.solana.com (GitHub login)
   and test USDC at faucet.circle.com (choose Solana Devnet).
2. Export its 64-byte secret key, either the base58 string from Phantom or Solflare,
   or the JSON array `solana-keygen` writes. Load it into your shell without
   putting it in history or in a file: `read -s SVM_PRIVATE_KEY && export SVM_PRIVATE_KEY`.
3. Run it against the API:

```
pnpm --filter @myboon/api x402:pay -- --base <API origin> --resource latest-updates --query "since=24h&limit=10"
```

Flags: `--max-usd` (default `0.05`) refuses any price above it. `--network devnet`
is the default; mainnet needs `--allow-mainnet` as well. Exit codes: `0` paid and
printed, `1` error (no payment, unless it failed after paying), `2` price over
`--max-usd` (no payment).

A good run prints the menu, then `Price: $0.01 (10000 base units)`, the network,
the asset and the pay-to address, then `Paid. Status 200.`, a `Settlement tx:` line,
an explorer link ending `?cluster=devnet`, up to 3 rows and `nextCursor`. The key is
never printed.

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
