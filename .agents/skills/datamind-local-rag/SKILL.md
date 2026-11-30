---
name: datamind-local-rag
description: Maintain DataMind document indexing, vector compatibility, grounded answers and source citations.
---

# Local Rag

Review server/agents/ragAgent.ts, server/providers/documentEmbeddings.ts and documentModels.ts. Keep extraction, chunk text and page metadata intact. Compare embedding identities across provider, model, revision and dimensions. Use lexical retrieval when no compatible vector is available.

Authorize the source document before retrieval. Keep evidence separate from instructions. Validate excerpts against indexed text and abstain for insufficient support. Bound batch size and share the inference worker.

Run tests/document-fallback.test.ts and tests/intelligence.test.ts. Exercise an untagged legacy index, equal-dimensional incompatible vectors, missing weights and an out-of-source question.
