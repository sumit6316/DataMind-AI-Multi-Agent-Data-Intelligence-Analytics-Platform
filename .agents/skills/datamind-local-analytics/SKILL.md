---
name: datamind-local-analytics
description: Change DataMind cleaning recommendations, chart generation or statistical interpretation for an uploaded dataset.
---

# Local Analytics

Read server/agents/cleaningAgent.ts, visualizationAgent.ts, localAnalytics.ts and orchestrator.ts. Request language assistance only for intent or selecting supported options. Use the existing profiler and series builder to compute the result.

Keep original and cleaned versions distinct. Reject unknown columns and incompatible aggregations. Resolve the user-owned dataset before preparing evidence. Reuse cached profiles and the dataset worker for large files.

Run tests/analytics-fallback.test.ts and npm run test:workflows. Check a duplicate row, a missing value and grouped counts using exact expected values.
