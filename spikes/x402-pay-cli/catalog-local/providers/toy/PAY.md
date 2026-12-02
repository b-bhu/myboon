---
name: toy
version: 0.1.0
title: Toy x402 spike
description: Throwaway #994 spike endpoint that answers an x402 v2 402 challenge on the local machine for testing.
use_case: Use only to test that a catalog probe reads an x402 v2 402 challenge from a local toy server.
category: devtools
service_url: http://localhost:3492
endpoints:
  - method: GET
    path: /x402/v1/toy
    description: Paid toy endpoint that returns a v2 x402 402 challenge for one cent of devnet USDC.
---

Throwaway spike. Not a real provider.
