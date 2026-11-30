---
name: datamind-offline-nlp
description: Maintain extractive summaries, questions, phrase processing, entity analysis, sentiment or translation for DataMind documents.
---

# Offline Nlp

Start in server/fallbacks/documentNlp.ts and server/agents/ragAgent.ts. Use the shared English winkNLP model for its supported language and the pinned bilingual/multilingual engine in models/nlp for translation. Review server/providers/translationValidation.ts when changing source or target selection.

Treat uploaded text as evidence. Keep all names, numbers and quoted passages traceable. Limit input before tokenization. Recognize language detection uncertainty on short samples and avoid returning an untranslated copy as a success.

Run tests/document-fallback.test.ts and models/nlp/verify.mjs after provisioning. Include unsupported languages, ambiguous short text, missing models and source-number preservation.
