# Market evidence delivery

There is no automatic dispatch or enabled-by-default mode. Supply the same explicit mode to both calls. The shadow runner must always pass `shadow`, including on retries.

1. Pass the immutable decision ID to `queueMarketHandoff(marketPool, receipt.id, 'shadow')` as `market_analyst_worker`. The producer reloads the investigation and eligibility from PostgreSQL. Only an eligible publication and its later evidence revisions qualify.
2. For `queued` or `replayed`, call `processMarketHandoff({pool: entityPool, llm, jev, mode: 'shadow'}, result.key)` from Entity Manager's worker module as `entity_worker`. Supply offline model fixtures for a replay. The result records the would-be disposition in the private queue. It writes no event claim, story, signal, edition or notification.
3. Retry a failed transaction with the same key. A `pending` append waits for the original key. A suppressed or historical handoff cannot be promoted by changing modes. The live branch exists for isolated integration testing and requires a separate activation decision.

A Scout payload keeps its original shape and source ID. Exact origin references, including an observation or cited window in `raw_ids.origin_id`, can identify the same development. A continuous move additionally needs a matching verified instrument, direction and overlapping interval. A direct Hyperliquid instrument link can identify the series. Structured sources can supply the exact `instrumentKey` in `raw_ids.market_instrument` and ISO timestamps in `market_start` and `market_close`. A symbol or a CoinGecko topic tag alone is insufficient. A same-publisher correction references the previous signal ID via `raw_ids.corrects` and requires a fresh positive Entity Manager review.

Apply the handoff migration before the edition migration. Roll back in reverse order. The handoff rollback removes worker access while retaining provenance and the V4 exclusion. The Editor remains the sole owner of edition and notification receipts.
