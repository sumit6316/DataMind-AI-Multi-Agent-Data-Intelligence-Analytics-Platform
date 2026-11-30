# Feature coverage without Gemini

Statuses below describe the tested Apple M4 host with the pinned local text, document and English speech models installed. The last column gives the behavior on a smaller installation. “Fully operational” refers to the described workflow and tested inputs. Language understanding and translation quality vary by input. [Test evidence](PROVIDER_TEST_RESULTS.md)

| Feature | Status | Tested path and behavior with fewer resources |
| --- | --- | --- |
| Landing, mascot, accounts, demo, Settings, history and downloads | Fully operational without Gemini | Existing client and SQLite flows. Settings checks local engines and can show a missing model. |
| CSV import, profiling, duplicate/missing/outlier detection, cleaning preview/apply/export | Fully operational without Gemini | Existing workers process actual rows, protect originals and preserve ownership. No model required. |
| Cleaning advice and data quality recommendations | Fully operational without Gemini | Profile-derived options can be applied and measured. Gemini and Ollama suggestions must satisfy the same option contract. |
| Dataset summaries and interpretation | Operational with reduced capabilities | Local Qwen selects measured facts. The fallback describes computed statistics on the selected version. Scope is limited to measured qualities. |
| Manual visualization, grouping, aggregation and export | Fully operational without Gemini | The existing chart builder calculates series for the six supported chart types. |
| Natural-language chart creation and recommendations | Operational with reduced capabilities | Qwen or schema rules select fields. A field/type mismatch triggers validation and a local alternative. Unsupported requests require clarification. |
| AI Chat and intent classification | Operational with reduced capabilities | Existing actions, rules, an optional classifier and Qwen use the current user's assets. With no LLM the assistant can route supported workspace actions and describe available context. |
| SQL drafting, explanation and correction suggestions | Operational with reduced capabilities | Real Qwen drafted an ID projection and grouped mean. Schema rules cover common projections, filters, ordering and aggregates. Complex questions may need the SQL editor. |
| SQL review, formatting and dialect conversion | Fully operational without Gemini | The optional pinned SQLGlot parser validates and converts supported constructs. SQLite review remains available without the parser. Converted SQL needs verification on the intended dialect. |
| SQL execution | Fully operational without Gemini | Owner-selected local SQLite only, with existing read-only validation, child isolation, time, result and byte limits. External schemas support drafting and review. |
| Document upload, extraction, chunking, source pages and lexical search | Fully operational without Gemini | PDF text, TXT and Markdown retain passage boundaries. Image-only PDFs require OCR upstream. |
| Semantic indexing and retrieval | Fully operational without Gemini | Real MiniLM encoder, 384-dimensional tagged vectors and hybrid scoring. Larger files get a bounded semantic subset of up to 384 passages, with lexical coverage across all passages. Old or incompatible vectors fall back to compatible reindexing or lexical retrieval. |
| Document QA and source citations | Operational with reduced capabilities | Local model or extractive answer with verified passage quotes. Missing support produces an explicit abstention. |
| Document summaries, study questions and selected-text explanations | Operational with reduced capabilities | Qwen or ranked source sentences, source-backed cards, entities and contextual explanation. Study prompts use a bounded excerpt. Extractive output is conservative. |
| Translation | Operational with reduced capabilities | M2M100 tested from English into French, German, Spanish, Portuguese, Hindi and Japanese. Source/target controls, script and number checks are active. A German fixture exposed a grammar error. Missing translation weights can fall through to the local LLM. |
| Keywords, entities and sentiment for document tools | Operational with reduced capabilities | Local term ranking and English winkNLP enrich source-based cards and explanations. Other languages have reduced linguistic coverage. |
| File transcription | Fully operational without Gemini | Real English Whisper.cpp inference from an uploaded audio file. Sherpa is an alternate. Model provisioning is required. |
| Streaming microphone transcription | Operational with reduced capabilities | Real English Sherpa streaming, interim/final segments and recovery. Windowed Whisper is available if Sherpa is absent. Accuracy depends on speech, noise and language. |
| Basic image animation | Fully operational without Gemini | Actual FFmpeg zoom/camera motion rendered to MP4. UI and job metadata identify the rendering mode. FFmpeg with H.264 encoding is required. |
| Generative image-to-video | Requires additional local hardware or model provisioning | Local ComfyUI submission, polling and output validation are implemented. A full diffusion render needs an installed compatible checkpoint, workflow and sufficient GPU memory. No real local diffusion render was certified on this host. |

[Installation instructions](LOCAL_MODEL_SETUP.md) · [Provider contracts](AI_PROVIDER_ARCHITECTURE.md)
