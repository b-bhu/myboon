# Profile enrichment v1

This pass is off by default. Apply the additive #1689 migration before enabling `ENTITY_MANAGER_PROFILE_ENRICHMENT=true` on the main Entity Manager run. The flag also enables durable approval reads, including replay. Existing explicit legacy approvals remain separate. No client, signal handler or Stories reader needs a provider key.

## Eligibility and revocation

A trusted service calls `atlas.approve_profile_identity(entity_uuid, subtype, actor, proposal_uuid)` after independent identity and subtype approval. Use a null last argument for an independently approved existing identity. A proposal requires the actual current #1688 approval and an explicit mapping to an unambiguous active canonical UUID. This path cannot create or activate identities.

The service can inspect `atlas.profile_identities`, `atlas.profile_refresh_jobs` and `atlas.profile_batch_approvals`. Jobs retain field coverage and sanitized evidence, the exact version and next check. Call `atlas.revoke_profile_batch(entity_uuid, batch_id, actor)` or `atlas.revoke_profile_identity(grant_uuid, actor)` to end visibility. A withdrawn proposal revokes the mapping. A new grant requires a new approval.

## Source configuration

Keep `ENTITY_MANAGER_PROFILE_SOURCES` in trusted server configuration. Each key is a canonical UUID. Verify identifiers and official HTTPS URLs independently before adding them. Do not include credentials, query strings, user-supplied URLs or private infrastructure. [Synthetic fixtures](./fixtures.v1.ts) describe the provider mappings. For example, this test-only binding requests an official directory and an official document.

```json
{
  "01900000-0000-4000-8000-000000000001": {
    "directory": { "id":"31", "type":"organization", "subtype":"public_company", "url":"https://official.example/entry/31" },
    "document": { "id":"31", "url":"https://official.example/docs/31" }
  }
}
```

The directory contract uses `id`, `name`, `type`, `subtype`, and plain values in `fields`. Optional `capabilities` must identify a verified metric for that exact directory selector.

Labelled facts require a matching name and identifier in the same record. Headings, table boundaries and unrecognized rows end that record. The next labelled fact needs a new identity match. For ordinary pages the exact pinned URL must include the verified identifier as a path segment or have a second verified source with the same identifier. Only complete explanatory sentences naming the subject qualify there. Conflicting subject headers or future effective dates anywhere in an extract block its use.

- For US issuers bind a zero-padded ten-digit `cik` and set the SEC contact user agent in `ENTITY_MANAGER_PROFILE_SEC_AGENT`.
- Bind a DeFi protocol with `llama: {slug,id}`, and a chain with `chain: {id,llamaId?}` using a numeric chain ID and optional verified DeFiLlama chain name.
- Set `ENTITY_MANAGER_PROFILE_FRESHNESS_DAYS` to a JSON object keyed by template (for example `{"defi":7}`). Template defaults are in [templates.ts](./templates.ts).
- Increment `ENTITY_MANAGER_PROFILE_PROVIDER_VERSION` for provider changes. Changes to a subject's source binding also schedule verification.
- `ENTITY_MANAGER_PROFILE_MAX_PER_RUN` defaults to five. Claims expire after interruption. Retry delay doubles from one minute to a bounded maximum. No request text, API secrets, job tokens or raw provider payloads belong in logs.

Disable the flag to stop the pass and return the worker to legacy approvals only. Retain approval history for historical reads. No production activation or backfill is part of this change.
