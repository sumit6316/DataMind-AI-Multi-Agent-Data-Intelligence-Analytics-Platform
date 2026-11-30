# Provider verification report

Verified on 30 November 2026 on an Apple M4 with 16 GiB unified memory and 10 CPU cores. All provider probes used synthetic records or the bundled public speech fixture. Production-browser checks ran against an isolated workspace with the cloud key empty. The existing user database was excluded from those tests.

## Release checks

| Check | Observed result |
| --- | --- |
| Type checking and production build | `npm run lint` and `npm run build` passed. After the restart, the homepage and health endpoint on port 3000 both returned HTTP 200. Health identified all 15 capabilities and the installed Qwen, MiniLM, M2M100, Sherpa and FFmpeg paths. |
| General regression suite | `npm test` covers the original agent, profile migration, relocation and intelligence suites plus gateway, analytics, document and media recovery. All 77 tests in 15 files passed in 8.56 seconds on the final run. |
| Production HTTP workflow | `npm run test:workflows` passed with Gemini and Ollama disabled. Includes CSV validation and reimport, 16,000-row profiling, cleaning, six chart types, SQL controls, AI workflows, account boundaries, migration and restart persistence. |
| Real document models | `node models/nlp/verify.mjs` and `node --import tsx scripts/verify-document-offline.mjs` exercised inference on CPU with remote fetch blocked. Synthetic upload and reindex, real citations, abstention, summaries, study, explanation and translation passed. |
| Real audio and video | `node tests/media-workflow.mjs` passed using authenticated WebSockets, real weights and actual H.264 encoding with external Node sockets blocked. Duplicate concurrent submissions, isolated downloads, conflicting idempotency keys and interrupted jobs were exercised. |
| Production browser | Chrome visited all ten workspace tools on an instance with external browser requests blocked. It opened Settings and all 15 capability rows, rendered a regional revenue chart, generated and executed a count returning 8, rendered a grounded summary and a local chat reply. A separate production run exercised real microphone/file input and FFmpeg playback. Both completed with zero uncaught page errors. |

## Failure injection and contract tests

The automated suite injects absent credentials, rejected credentials, 401/403, rate limits and quota, 500/503, transport failure, timeout, invalid JSON, invalid typed output, missing providers and simulated memory exhaustion. It checks cross-capability suppression for credential failures, capability-local isolation, bounded concurrency, cancellation during readiness and inference, one recovery probe, private error handling and holding capacity while a timed-out engine finishes. The OOM case is a simulated engine failure. The tests never exhaust the host's RAM deliberately.

Document cases include incompatible vectors of the same width, legacy records, unrelated questions and generated text unsupported by its alleged citation. Media checks include an interrupted live provider after partial text, replay of the uncommitted window through real Sherpa, ComfyUI protocol and accelerator-readiness fixtures, and ambiguous submission handling. Data tests include validation against actual columns, numeric grounding, user isolation and execution limits. Local rules continue serving subsequent users after an unsupported request.

## Real provider results

| Workflow | Observed result |
| --- | --- |
| SQL reproduction from the screenshot | “print all id” produced a read-only ID projection via Ollama. A separate fixture preserved leading zeros and duplicate IDs. A real group-average query returned 3 and 9 for its two groups. The no-model path also generated and executed the projection. |
| Analytics | Real Ollama selected computed profile facts, including mean and median 6. A chart request with an unusable model proposal fell back to validated rules. A configured-key test returned actual Gemini chart totals of 14 and 10 and a valid ID projection. Cleaning returned the measured missing cell and duplicate via rules. General chat used Gemini classification and an Ollama reply in that run. |
| Document QA and search | 3/3 small paraphrase queries ranked their intended passages first with real MiniLM. The production API returned a page-two citation for a known count of 317 and abstained on an unsupported question. A real Gemini embedding call returned two valid 384D vectors with revision 2. Both 384D providers retain independent tagged spaces. |
| Document generation | Real Qwen produced a source summary and selected-text explanation. Conservative study and QA fallbacks returned source-backed outputs. Separately, configured Gemini completed validated QA, summary, study, explanation and Spanish translation on synthetic documents. |
| Translation | M2M100 preserved the weekday when translating into six UI destinations. Hindi and Japanese were separately verified through the API with the dedicated local model. One German output had a grammatical agreement error. |
| Speech | On an 11-second public English recording, Whisper reproduced all 22 reference words. Sherpa word error rate was 4/22 and it delivered 36 interim updates. A live Gemini streaming test finalized recognizable speech in 14.47 s including real-time pacing. |
| Video | FFmpeg produced a decodable five-second 640×360, 24 fps H.264 MP4 with 120 frames and 107,176 bytes. A real local diffusion render and a billable cloud Gemini video render remain unverified. |

The final post-build rerun also passed the HTTP, document and media acceptance scripts. On that run the document summary and study responses used source-based rules, the explanation used Ollama, and both translations used M2M100. Results can select a different engine when a candidate fails validation.

## Measured latency and memory

| Engine | Fixture and measurement |
| --- | --- |
| Ollama Qwen3 0.6B Q4_K_M | 3/3 route, city extraction and simple SQL checks passed. First request 3.34 s including 2.62 s load. Warm extraction 236 ms and SQL 772 ms. Ollama reported 788 MiB allocated. |
| Ollama Gemma 3 4B | Same three checks passed. First request 11.09 s including 9.05 s load. Warm extraction 916 ms and SQL 4.09 s. Ollama reported 2,749 MiB allocated. The smaller Qwen model was selected for the default. |
| MiniLM and M2M100 | MiniLM processed three passages in 540 ms cold and three queries in 6 ms warm, with 222 MiB worker RSS. First M2M100 translation 5.63 s. Subsequent test translations 0.65–5.18 s, with peak worker RSS of 1,990 MiB in that run and 2,440 MiB in a repeat. |
| Sherpa, Whisper and FFmpeg | Sherpa 704 ms cold and 244 ms warm, Whisper CPU CLI 1.22–1.38 s per fixture, FFmpeg 227 ms for the reference render. |

These are small acceptance fixtures from one machine. Model allocations and measured process RSS describe different resources. The checks establish execution, fallback and response contracts on this host. They provide limited evidence about difficult SQL, document reasoning, other language pairs or noisy audio. External network access was restricted within the indicated test processes. A machine-wide air-gap or firewall audit was outside the verification run.

Reproduce the language measurements with `node scripts/benchmark-local-llm.mjs` and, if the comparison model is installed, `node scripts/benchmark-local-llm.mjs gemma3:4b`. See the [feature statuses](FALLBACK_FEATURE_MATRIX.md), [setup](LOCAL_MODEL_SETUP.md), [analytics fixtures](research-analytics.md), [document model checks](research-nlp.md) and [media checks](research-media.md).
