# Market Analyst observations

The worker starts disabled. In shadow mode it writes only market coverage, attempts and evidence. It cannot claim a Scout signal, invoke a model or publish a Story. Stop the process and leave MARKET_ANALYST_ENABLED unset to roll back. Keep the tables for replay.

## Running

Use pnpm --dir packages/market-analyst worker for the UTC hourly loop, or append --once for an external scheduler. Start after the hour closes. A restart immediately checks the last completed hour. Admission odds favor previously deferred instruments. Every HTTP attempt reserves a durable slot before it starts. The conservative reservation also counts interrupted and closed-market checks. No automatic HTTP retries occur inside a cycle.

After separate migration approval, the worker requires MARKET_ANALYST_ENABLED=true and MARKET_ANALYST_DATABASE_URL for a dedicated login inheriting only market_analyst_worker. The migration creates a non-login role. Set ENTITY_MANAGER_VERIFIED_INSTRUMENTS to the same reviewed registry as #1692. MARKET_ANALYST_PRIMARY is a JSON array of approved primary references with assetId and cohort. Supply at most one reference per asset per cohort. Recheck this allowlist whenever primary mappings or cohort definitions change.

MARKET_ANALYST_CONCURRENCY defaults to four and MARKET_ANALYST_BUDGET defaults to 120 per UTC hour across runs. MARKET_ANALYST_PROVIDER_LIMIT can lower that cap for each provider. A server Retry-After pauses further admissions for that provider.

## Evidence and replay

The initial supported feed is Hyperliquid. It reports volume in base units. CoinGecko's shared price route returns rolling 24-hour volume, so spot coverage reports unsupported_turnover. Do not substitute perpetuals for spot. Session schedules require verified open and close timestamps. Supply at least 14 earlier comparable sessions plus the current session. Missing bars remain gaps. Three extra hours are read when resuming four-hour windows. A fresh continuous bootstrap covers 14 days before the latest four-hour window.

Times are UTC milliseconds. A window needs every completed five-minute candle. Its ID binds the cohort, asset, venue, provider instrument, currency, unit, duration and close. The first valid observation wins. Historical repairs cannot be used as fresh alerts. Downstream users should call cite before referencing an observation, and use its immutable snapshot. Routine cleanup removes only uncited raw copies and raw copies with separate citations after 35 days. Audit receipts and citations stay available.

For isolated tests set MARKET_ANALYST_TEST_ADMIN_URL to a loopback PostgreSQL 17 admin URL. The Atlas harness refuses remote hosts and creates a disposable database. Run pnpm --dir packages/market-analyst test and pnpm --dir packages/market-analyst typecheck. The provider is simulated.

## Shadow investigations

After the #1710 migration, construct `createInvestigator(pool, options)` once per worker with the verified instrument registry, #1708 references and #1693 research settings. Optional `minimumTurnover` values are keyed by exact target and expressed in its base unit. Only an admitted #1709 representative can use the returned function. Pass its hour, observationId, entityId and asOf in UTC milliseconds for the two instants. An unresolved subject can use a null entityId. The existing collection loop does not schedule investigation or publication.

The earliest vote start caps the supplied cutoff. A request before the last contributing frame became available returns `not_admitted`, including for waves and overlapping durations. Older candidates without that timestamp require the vote start. A conflicting entity leaves no new reservation. Reuse the same admission on retries. A later admitted watch can produce a new version under the same investigation ID. Handle busy or pending_prior by retrying the same admission. In historical mode fresh research is disabled and pending_live indicates unfinished live work. A saved report always replays as recorded.

Use only cited facts for measurements. Treat the history and profile as untrusted context. The available spot and perpetual adapters cannot independently confirm each other's moves. A missing second venue, disputed measurement or unknown catalyst remains explicit. Keep the private reports and durable citations when disabling investigation.
