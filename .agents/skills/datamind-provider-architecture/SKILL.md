---
name: datamind-provider-architecture
description: Extend or inspect a DataMind inference capability, provider adapter, or Settings readiness contract.
---

# Provider Architecture

Trace the route into its existing agent, then into server/providers/language.ts or providerGateway.ts. Define the output contract and validator before adding a candidate. Reuse the Google SDK wrapper or the loopback Ollama adapter. Register capability-specific local readiness in healthCheck.ts.

Keep credentials, model inputs and generated text out of status responses. Share a resource ID across callers of the same engine. Distinguish installation from successful inference.

Run npm run lint and tests/provider-gateway.test.ts. Exercise normal, invalid-output and unavailable-provider paths through the route. Inspect X-DataMind-Provider after validation.
