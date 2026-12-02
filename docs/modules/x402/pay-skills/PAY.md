---
name: myboon
title: MyBoon
description: "Crypto entities, dated events and written briefings from MyBoon's news pipeline: who matters, what happened, what to watch. Paid per call in USDC on Solana."
use_case: "Get a briefing on a crypto token, protocol, person or topic, or the latest events attached to it."
category: data
service_url: https://api.myboon.tech/x402/v1
openapi:
  path: openapi.json
---

# MyBoon

Pay-per-call access to MyBoon's Atlas data: the entities we track, dated events
attached to them, written briefings, and the analyst's kept decisions. Each call
costs a few cents of USDC on Solana.

- Free menu: `GET https://api.myboon.tech/x402/v1`
- Agent guide: `GET https://api.myboon.tech/x402/v1/guide.md`
- OpenAPI 3.1: `openapi.json` beside this file, or `GET https://api.myboon.tech/x402/v1/openapi.json` (the live version)

This file is a catalog entry for pay-skills. It is not submitted yet: pay-skills
lists only endpoints that take mainnet payments, and our mainnet switch-on is a
separate decision.
