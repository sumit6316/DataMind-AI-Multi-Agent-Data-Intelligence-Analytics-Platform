---
name: datamind-provider-tests
description: Write or run DataMind provider fallback, isolation, production HTTP or offline model acceptance tests.
---

# Provider Tests

Separate fast failure injection, deterministic HTTP flows and opt-in real inference. Use a fresh DATAMIND_DATA_DIR, empty cloud credentials and isolated sessions. Review docs/PROVIDER_TEST_RESULTS.md and tests/provider-gateway.test.ts.

Assert returned data, actual selected provider and ownership. Use anonymous fixtures. Block external inference for offline tests and distinguish a simulated failure from a real-model run. Clear configuration between cases.

Run npm test, npm run lint, npm run build and npm run test:workflows. Run the provisioned model and media checks separately. Record environment, latency, observed outputs and any skipped hardware paths.
