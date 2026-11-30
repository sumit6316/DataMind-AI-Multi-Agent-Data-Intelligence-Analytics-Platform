---
name: datamind-provider-recovery
description: Diagnose Gemini credential, quota, timeout or outage errors and local provider failures in DataMind.
---

# Provider Recovery

Start with Settings, server/providers/providerGateway.ts and server/lib/gemini.ts. Distinguish account-wide credential/quota failures from capability-specific output errors. Reuse the bounded retry and single-probe recovery policy.

Keep prompts, API keys and raw upstream error bodies out of user-visible messages. Caller cancellation ends the chain. Retain the resource slot for an uncooperative timed-out job until it actually settles.

Run tests/provider-gateway.test.ts and tests/gemini-recovery.test.ts. Simulate concurrent 429s, a timeout and subsequent healthy recovery before testing a live provider with synthetic input.
