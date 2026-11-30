# DataMind AI provider architecture

A missing API key leaves CSV operations, read-only SQLite, lexical document retrieval and bounded analytical rules available. Provisioned local models add language generation, learned embeddings, translation and speech. Gemini remains the preferred remote engine. The workspace uses the same sessions, routes, storage and response contracts across providers.

```mermaid
flowchart TD
    Browser[React workspace] --> API[Express · authenticated assets]
    Browser --> WS[Authenticated audio WebSocket]
    API --> Agents[Cleaning · charts · SQL · documents · chat]
    Agents --> Compute[Profiler · chart worker · SQLite worker]
    Agents --> Gateway[Capability gateway]
    API --> Jobs[Owned video task and idempotency key]
    Jobs --> Gateway
    WS --> Gateway
    Gateway --> Cloud[Gemini SDK]
    Gateway --> LLM[Loopback Ollama]
    Gateway --> ONNX[Local ONNX worker · MiniLM and M2M100]
    Gateway --> Speech[Sherpa ONNX and Whisper.cpp]
    Gateway --> Video[ComfyUI or FFmpeg camera motion]
    Gateway --> Rules[Schema and source-based rules]
    Gateway --> Validate[Candidate-specific output validator]
    Validate -->|accepted| Reply[Existing response and provider metadata]
    Validate -->|rejected| Gateway
    Compute --> Reply
```

## Audit of cloud dependencies

| Original caller | Input and output | Replacement and acceptance criteria |
| --- | --- | --- |
| Cleaning recommendation and Chat cleaning strategy | Computed profile or requested edits → cleaning options | Validated option sets, local Qwen or profile rules. The existing worker applies explicit options to real rows. |
| Visualization prompt | Schema, data profile and request → chart specification | Language model or local chart rules. Field names, chart types and aggregation must be usable on the selected dataset. The application calculates displayed values. |
| SQL assistant | Owner-selected schema and question → read-only SQL, explanation, tips | Qwen or scoped SQL rules, optional SQLGlot parse/format/translation and existing isolated SQLite execution. Schema-only connections can supply drafts. |
| Chat routing, free-text reply and profile interpretation | Current turn, recent turns and chosen assets → route, text or typed artifact | Local intent rules, optional explicitly configured Python classifier, language gateway and context-specific fallbacks. Profile interpretations select measured facts by index. |
| RAG embedding at index and query time | Passage batches or query → vectors | Gemini embedding model metadata or pinned MiniLM, tagged with provider, model, revision and width. Lexical retrieval is independently available. |
| RAG answer, summary, study questions, selected-text explanation | Retrieved chunks or selected text → cited answer, prose or cards | Validate each candidate, verify excerpts, or construct results from source passages. Insufficient evidence produces an explicit abstention. |
| Translation | Source text, source and requested target → translated text | Gemini, dedicated M2M100, then local LLM as available. Preserve numeric content and check script, source echoes and language plausibility. |
| Live/file transcription | Session-scoped PCM → interim and final segments | Gemini Live, Sherpa or Whisper.cpp. A file prefers Whisper locally. Streamed input prefers Sherpa. The server retains the active window for fallback. |
| Image animation | Owner's image, prompt, aspect and duration → playable MP4 and job state | Gemini Omni or trusted local ComfyUI for generation. FFmpeg emits labeled camera motion. Validate the container, video track and sample data before completing the task. |
| Optional standalone FastAPI service | Request and optional schema → route and parameters | Its private stdio child reuses the same TypeScript language gateway. Python falls back to local rules when the bridge is busy or unavailable. The workspace classifier endpoint itself only classifies locally. |
| Health, Settings and media controls | Configuration and recent execution → availability | The key-present flag is retained for old clients. Actual eligibility, installed models, cooldowns and recent validated executions have separate fields. |

## Dispatch, cancellation and security

[The gateway](../server/providers/providerGateway.ts) owns capacity, deadlines and cooldowns. Each candidate supplies availability, execution and validation. A candidate wins only after validation. Most structured features use [the language adapter](../server/providers/language.ts), which validates both cloud and local output. SQL and chart rows continue to come from the computation layer. The machine loads one Ollama model at a time under the recommended configuration.

Per-capability transient failures start with approximately three seconds of cooldown, then increase with jitter. Recognized Gemini credential and quota errors cool the entire provider for roughly a minute initially. The next eligible request probes an expired circuit. Saturated engines are skipped so another user's work can continue. The SDK's automatic HTTP retries are disabled. The Gemini text adapter owns its limited model retry sequence within the gateway deadline. A cancelled request ends the chain. A timed-out operation holds its capacity slot until its underlying promise settles. Job submissions have additional rules for ambiguous remote acceptance. Circuit and capacity state are process-local. Deployments with multiple Node processes need coordinated limits and durable shared job ownership before scaling writers.

The API loads assets using their owner IDs. SQL executes in the existing read-only child with time, result and size limits. Uploaded text is untrusted evidence. Model downloads run during setup. Ollama uses a loopback origin and local weights, and follows no redirects. ONNX inference runs in a separate child using local files. ComfyUI accepts only the operator's configured workflow. Uploaded files, weights, database contents and credentials stay outside source control.

`GET /api/health` returns installed alternatives and recent verification. `X-DataMind-Provider` and `X-DataMind-Capability` describe the last validated gateway operation in that HTTP response. Pure computations need no AI header. The optional Python workspace classifier accepts loopback endpoints. A health refresh probes local services without generating billable cloud text. The workspace shows request-specific execution status and Settings lists capabilities separately.

## Upstream review and selection

| Reviewed source | Decision |
| --- | --- |
| [AMD skills · 8050a6148be1](https://github.com/amd/skills/tree/8050a6148be1/skills/local-ai-app-integration) | Installed the MIT local app integration skill. Its Embeddable Lemonade path targets Windows/Linux x64, with macOS support described as beta. The existing Apple Silicon installation can share Ollama. |
| [Ollama · d0e848237e61](https://github.com/ollama/ollama/tree/d0e848237e61) | Selected the MIT runtime. Reviewed its API, model listing, show metadata, JSON schemas and residency controls. The app uses a separate process and checks the installed digest before generating. |
| [Ollama JS · c276d078eee3](https://github.com/ollama/ollama-js/tree/c276d078eee3) | Reviewed the MIT client, structured-output examples and abort implementation. Three local HTTP endpoints need only Node fetch and request-scoped AbortSignal. |
| [Qwen3 · 7a2f61ffc7a2](https://github.com/QwenLM/Qwen3/tree/7a2f61ffc7a2) | Chose the Apache-2.0 0.6B Q4_K_M model after comparing it with the installed Gemma 3 4B on route, extraction and SQL fixtures. The pin and measured results are recorded separately. [Model card](https://ollama.com/library/qwen3:0.6b) |
| [node-llama-cpp · acf921ab3c45](https://github.com/withcatai/node-llama-cpp/tree/acf921ab3c45) | Reviewed the MIT native bindings, GGUF model loading, constrained generation and context lifecycle. A second model host would add native installation and memory lifecycle work to this deployment. |

The remaining source reviews cover analytics skills, SQLCoder, SQLGlot and DuckDB in [analytics research](research-analytics.md), the NLP skills, model runtimes and translation projects in [NLP research](research-nlp.md), and the speech and video tools in [media research](research-media.md). These records explain the selected libraries, alternatives, model prerequisites and licensing. Code and weights can have different licenses.

## Maintenance and release

Provider source lives in [server/providers](../server/providers). The existing [agents](../server/agents), [Express API](../server/routes/api.ts), [WebSocket relay](../server/liveTranscribe.ts) and [workspace views](../src/components/views) retain their public entry points. [Model manifests](../models), [provisioning and verification scripts](../scripts), the [test suite](../tests) and [project skills](../.agents/skills) ship alongside them. The ten project skills cover architecture, NLP, analytics, SQL, RAG, transcription, media, recovery, tests and performance. Eight upstream development skills were installed for Codex. The application runs independently of the Codex client.

For staging, package the runtime source, lockfiles, frontend build, SQL.js WASM, Python SQL helper and model manifests. Provision optional weights and binaries separately, then verify readiness and exercise a synthetic request with the cloud disabled. The project-wide release gates, rollback considerations and existing deployment status are in [decision.md](../decision.md). See the [local setup](LOCAL_MODEL_SETUP.md), [feature matrix](FALLBACK_FEATURE_MATRIX.md) and [verification report](PROVIDER_TEST_RESULTS.md).

### Files touched by this implementation

| Area | Source and configuration |
| --- | --- |
| Shared routing | `server/providers/{providerGateway,language,localLlmProvider,healthCheck,classifierEndpoint,pythonClassifier}.ts`, `server/lib/gemini.ts`, `models/llm.json` |
| Analytics | `server/agents/{cleaningAgent,visualizationAgent,sqlAgent,sqlReview,localAnalytics,orchestrator}.ts`, `python_service/{sql_tools.py,requirements-sql.txt}` |
| Documents | `server/agents/ragAgent.ts`, `server/fallbacks/documentNlp.ts`, `server/providers/{documentEmbeddings,documentModels,translationValidation}.ts`, `models/nlp/{manifest.json,package.json,package-lock.json,infer.mjs,provision.mjs,verify.mjs,.gitignore}` |
| Media and persistence | `server/liveTranscribe.ts`, `server/providers/{transcriptionProvider,videoProvider,mediaReadiness}.ts`, `python_service/media_sherpa.py`, `server/db/store.ts` |
| API and standalone service | `server/routes/api.ts`, `python_service/{main.py,requirements.txt}`, `python_service/agents/{orchestrator,provider_bridge}.py` |
| Client | `src/components/DashboardLayout.tsx`, `src/components/views/{SettingsView,DataCleaningView,SqlAssistantView,DocumentRagView,MediaStudioView}.tsx`, `src/{lib/api.ts,types/datamind.ts,workspace.css}` |
| Setup, verification and dependencies | `scripts/{provision-llm.mjs,benchmark-local-llm.mjs,provision-media.py,verify-document-offline.mjs}`, root npm manifests, `.env.example`, `.gitignore`; fallback, readiness and recovery tests in `tests/`, including `workspace-flow.mjs` and `media-workflow.mjs` |
| Documentation and agent guidance | `decision.md`, `README.md`, the seven implementation and research documents under `docs/`, and ten `SKILL.md` entries under `.agents/skills/` |
