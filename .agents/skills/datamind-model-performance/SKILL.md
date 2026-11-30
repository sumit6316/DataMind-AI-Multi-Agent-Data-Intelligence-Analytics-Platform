---
name: datamind-model-performance
description: Benchmark or tune model choice, execution bounds, memory or cold-start latency in DataMind.
---

# Model Performance

Inspect models/llm.json, models/nlp/manifest.json, server/providers/localLlmProvider.ts and documentModels.ts. Record CPU, available accelerator, quantization and revision. Benchmark a cold model then repeat with the same fixtures warm.

Limit concurrent inference per engine. Keep model execution outside the Express event loop. Use loopback, bounded contexts and read-only model caches at runtime. Report worker RSS and Ollama model allocation as separate metrics.

Use node scripts/benchmark-local-llm.mjs and node models/nlp/verify.mjs. Score outputs and latency on the same fixtures and validate service behavior under parallel load and cancellation before changing defaults.
