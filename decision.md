# DataMind — product and architecture decisions

**Reviewed 30 November 2026.** DataMind is an analyst workspace for importing data, inspecting its quality, reviewing changes, and tracing results to a file, query, or passage. The public entrance introduces Pip, the interactive 3D guide. A signed-in user gets ten workspace tools backed by one Node.js server.

**Delivery status.** The repository has working commands for type checking, tests, production builds, and production startup. It contains no CI workflow or deployment manifest. The [CI/CD section](#cicd-and-release) records the existing checks and a proposed path from pull request to deployment and rollback. An external deployment, if any, cannot be determined from this checkout.

| If you want to understand… | Start here |
| --- | --- |
| What a visitor or analyst can do | [Feature guide](#feature-guide) |
| Which code runs where, and why | [Runtime architecture](#runtime-architecture) |
| How a file, question, or job moves through the app | [Data and request lifecycles](#data-and-request-lifecycles) |
| What is saved, where credentials go, and how failures behave | [Storage and identity](#storage-and-identity) · [Provider behavior](#provider-behavior) |
| How to run, test, package, and release DataMind | [Local operation](#local-operation) · [CI/CD and release](#cicd-and-release) |

## Feature guide

### Public entrance and accounts

- **Pip and the studio door.** At `/`, clicking the modeled door or activating **Open the door** takes the visitor to `#/welcome`. A raycast distinguishes the door from the bunny. A shared animation clock swings the hinged door, moves it aside and reframes Pip. Pointer movement guides the face and body, a bubble trails the mouse, dragging rotates the character, and a tap triggers a hop. Scroll changes the pose. The visitor can switch between Lilac, Opal, and Ink, pause motion, use keyboard controls, or replay the entrance. The ordinary HTML controls still open the welcome page when WebGL is unavailable.
- **About DataMind.** The public product page at `#/about-datamind` has an agent gallery, an interactive workflow walkthrough, illustrative product previews, and a contact form. Submitting the form validates the fields and stores an inquiry. The illustrated “Report Agent” and decision brief are examples in the product tour.
- **Register, sign in, or try the demo.** Registration creates an analyst account. Sign-in restores access to its files and history. Each demo creates a fresh user with sample CSVs, a read-only retail database connection, and an operations brief. The demo exercises the same server routes as a regular account. Signing out revokes the current session and clears the browser's active selections and tool handoffs.

Implementation entry points are [StudioLanding](src/components/StudioLanding.tsx), [BunnyMascot](src/mascot/BunnyMascot.tsx), [PublicWebsite](src/components/PublicWebsite.tsx), [App](src/App.tsx), [authentication](server/auth.ts), and [demo seeding](server/demoSeed.ts).

### The ten workspace tools

| Destination | What the user does | How it works and what the user gets |
| --- | --- | --- |
| **Overview** · `#/overview` | Check workspace health, open a recent file or run, upload data, rename or delete a dataset. | The server aggregates the user's dataset profiles, documents, connections, and tasks. A dataset with an available cleaned file and saved report contributes its cleaned measurements. Completeness uses cells as its denominator, duplicate rate uses rows, and outlier flags count individual column observations. |
| **Data Cleaning** · `#/cleaning` | Choose a CSV, set rules or request suggestions, inspect the preview, then apply and download. | The server calculates a before/after profile, removed-row count, changed-cell count, and a sample of edits. Applying writes a separate cleaned CSV and records the run. Reapplying starts from the original and replaces the current cleaned version. Gemini, local Ollama and measured profile rules can supply suggestions. |
| **Dataset Profiler** · `#/profiler` | Switch between original and cleaned data and inspect individual columns. | The profiler shows field types, missing and distinct counts, frequent values, numeric summaries, distributions, skewness, and outlier flags. It treats identifiers such as zero-padded codes as text. A bounded row preview provides examples from the selected version. |
| **Data Visualization** · `#/visualization` | Choose fields, chart type, filter, ordering, aggregation, labels, and palette, or describe a chart in plain language. | The server validates the specification against the selected CSV and computes the series. React renders bar, line, pie, scatter, histogram, or box plots. SVG exports the graphic, while CSV exports its displayed series, including the active filter and aggregation. A chat chart can reopen in the builder. |
| **AI SQL Assistant** · `#/sql` | Import a dataset version as a table or supply a PostgreSQL/MySQL schema. Inspect columns, type a query or request a draft, review it, then execute. | A CSV import creates an independent SQLite snapshot. The gateway uses Gemini, local Ollama or schema rules to draft SQL. SQLGlot supports local review and dialect conversion. Local SQLite connections support read-only execution, paged results, and CSV export. External entries accept pasted `CREATE TABLE` definitions for drafting. They do not connect to a remote database. |
| **Document Intelligence** · `#/documents` | Upload a searchable PDF, TXT, or Markdown document. Ask a question, open a citation, summarize, translate, generate study questions, or explain a selection. | The server extracts and indexes text by page. The viewer opens the extracted page and highlights the cited passage. Answers with insufficient evidence report that outcome. Summaries can be saved on the document. A scanned PDF needs OCR before upload. |
| **AI Chat** · `#/chat` | Start or revisit a thread, attach a file, select data/document/database context, send a request, cancel, retry, or delete a thread. | The orchestrator selects a tool and returns a reply and, where applicable, a cleaning plan, profile, chart, SQL draft, or cited answer. An artifact carries source IDs into the corresponding tool. Reviewing a proposal and applying a cleaning operation or executing SQL are separate user actions. |
| **Live Audio & Video** · `#/studio` | Transcribe microphone input or an audio file, copy or export the transcript, save it as a document, or animate an image. | The browser streams mono 16 kHz PCM over an authenticated WebSocket and shows interim and final text. Saving creates a document usable in Document Intelligence. For video, the user submits a PNG, JPEG, or WebP with a prompt, aspect ratio and duration. The server records an owned video job, tries eligible generative providers, or renders labeled camera motion with FFmpeg. |
| **History** · `#/history` | Filter by agent, page through runs, expand one, or reopen its source document. | Task records supply status, timestamp, inputs, outcome, and error details. The view shows 20 records per page, refreshes active runs, and handles deleted or unavailable document sources. |
| **Settings** · `#/settings` | Change the display name, switch theme, reduce motion, or refresh integration status. | A profile edit updates the server. Theme and motion preferences persist on the device. The status panel reads the storage mode and provider configuration flags from the health endpoint. |

**Shared controls.** The desktop sidebar can collapse, and a drawer serves narrow screens. Command search opens tools and workspace records. Quick upload accepts a CSV or document, keyboard shortcuts expose these actions, and the assistant panel carries a draft prompt into Chat. Workspace state keeps the selected dataset ID and version, document ID, and connection ID in per-user session storage. Two uploads with the same filename remain distinct. Source IDs and one-time drafts transfer editable chart settings, SQL text, cleaning rules, or a citation between views. [Workspace shell](src/components/DashboardLayout.tsx) · [Selection and routing](src/lib/workspace.tsx) · [Artifact handoffs](src/lib/toolDrafts.ts)

## Runtime architecture

```mermaid
flowchart TD
  Browser["Browser · React, charts, Pip, microphone"] -->|HTTP /api| API["Express · authentication and routes"]
  Browser -->|WebSocket audio| Live["Live transcription relay"]
  API --> Agents["TypeScript tools and chat orchestrator"]
  API --> Store["sql.js workspace store"]
  Agents --> Store
  Agents --> Workers["Dataset worker threads"]
  Agents --> Query["Read-only SQLite child process"]
  Store --> Disk["Persistent volume · workspace DB and files"]
  Workers --> Disk
  Query --> Disk
  Store -. optional record mirror .-> Mongo["MongoDB"]
  Agents -. optional classification .-> Python["FastAPI classifier"]
  Agents --> Gateway["Capability gateway"]
  Live --> Gateway
  Gateway --> Gemini["Gemini"]
  Gateway --> Local["Ollama, local model workers and deterministic engines"]
```

| Decision in the code | Reason and operational consequence |
| --- | --- |
| **One same-origin HTTP server** | Express owns the API, session checks and WebSocket upgrade. In development it mounts Vite middleware. In production it serves the compiled SPA from `dist/`. One origin supports cookie-based HTTP and WebSocket authentication. Deployment needs a long-running process with WebSocket support. |
| **React views share asset identity and version** | Hash routes preserve navigation. Context carries the actual file ID and version across tools. A chart built from a cleaned file can be traced to that input even when display names coincide. |
| **Local computation, optional model assistance** | TypeScript parses, profiles, cleans and aggregates real data. SQL executes against local SQLite. Gemini can propose a configuration or generate language. The application still validates the configuration, computes the result, or checks the cited excerpt. Manual data workflows remain usable during a provider outage. |
| **Bound CPU-heavy work** | Worker threads handle CSV profile, preview, cleaning, chart computation and CSV-to-SQLite import. The scheduler admits two active jobs and twelve waiting jobs, with a 90-second timeout per running job. SQL queries have their own interruptible child process. Prompt-based chart suggestion also reads and profiles its source on the Node thread. |
| **Keep records and files together during deployment** | The application queries one in-memory sql.js database and exports it to disk after writes. CSV, source-document, derived SQLite and video files have independent paths. A stable writable volume and a single writer match this design. Multiple replicas writing the same snapshot can overwrite one another. |
| **Generate the mascot in the browser** | Indexed custom geometry builds the bell, ears, eyes and feet. A hierarchical rig, quaternion interpolation and GSAP animate the joints. Physical materials, a thin-film shader, soft contact shadows and generated studio reflections supply the finishes. Adaptive resolution and offscreen suspension bound rendering cost. The React wrapper loads the renderer on demand, supports reduced motion, and handles WebGL loss and recovery. |

The Node entry point wires the runtime. The core implementation is in [server.ts](server.ts), [API routes](server/routes/api.ts), [dataset scheduling](server/lib/datasetJobs.ts), [SQL execution](server/agents/sqlQuery.cjs), [workspace storage](server/db/store.ts), and [the mascot scene](src/mascot/scene.ts).

## Data and request lifecycles

### From CSV upload to a reproducible chart

1. **Import.** The uploader accepts a CSV up to 20 MiB. The parser handles quoted fields and a byte-order mark. It checks for nonempty, distinct headers, consistent row widths and at least one data row on a new upload. The server assigns an ID, saves the original, and stores the profile. The preview contains up to 50 rows.
2. **Inspect.** Numeric profiles include quartiles, median, mean and spread. An observation outside the 1.5 × interquartile range fences is flagged for review. For datasets with cells, the profile quality score is the rounded value of `completenessPercent − 25 × duplicateRows / rowCount`, bounded to 0–100. An outlier alone does not lower this score. One current edge case is a cleaned dataset with zero rows. The profiler assigns 0, while the Overview per-dataset calculation yields 100. Use the row count when interpreting an empty result.
3. **Preview and apply.** The cleaner trims whitespace, removes duplicate rows, standardizes types, handles missing values, and finally caps or removes outliers. Each step runs only when enabled. Missing-value strategies include dropping rows or filling with a mean, median, mode, or constant, with per-column overrides. Preview returns the impact without writing a cleaned file. Applying the rules produces a new cleaned snapshot, its profile and a task record. The original remains available for export.
4. **Reuse.** Select the cleaned version in Visualization, group by a category and sum a numeric measure. The server returns the aggregated series. Exporting that series preserves the groups shown on screen. Importing the same version into SQL instead creates a point-in-time table, so later cleaning requires a fresh import to update the SQL input.

Implementation is in [cleaning and profiling](server/agents/cleaningAgent.ts), [profile migration](server/lib/datasetProfiles.ts), [chart calculations](server/agents/visualizationAgent.ts), and [SQL import and validation](server/agents/sqlAgent.ts).

### From an analyst's question to a reviewable result

Chat considers the current message and up to eight recent messages from the thread. It first checks local intent rules, then consults the optional Python classifier for unresolved requests, then requests validated classification through the language gateway. The supported routes are cleaning, profile, visualization, SQL, document retrieval, and general analysis. A tool resolves an asset by explicit ID, unique name in the request, or the only eligible asset. If several candidates remain, the user selects one.

For example, asking for all IDs in a selected database gives SQL Assistant the schema and the question. Gemini, local Ollama or schema rules draft a query. The server checks for a single read-only `SELECT` or `WITH` statement, and Chat offers a review link. On **Execute**, an owner-scoped SQLite connection is opened in a disposable child, with a five-second deadline, up to 500 returned rows and a 2 MB result limit. An execution failure appears in History. A query rejected at validation is returned to the editor before an execution task starts. A user can also enter the SQL directly.

Each orchestrated request starts a task. Successful turns save the user message, assistant reply, attachments and artifact against the thread. Failure or cancellation updates the task. Cancelling the browser request propagates to supported provider calls. A worker already performing local computation can complete independently. [Chat orchestration](server/agents/orchestrator.ts) · [Chat UI](src/components/views/AiChatView.tsx)

### From a document question to a source page

1. The server extracts text with its page boundaries and splits each page into passages targeting 850 characters with 150 characters of overlap. It stores passages and any embeddings alongside the document. A lexical index remains available if embeddings cannot be generated.
2. On a question, retrieval ranks passages by lexical overlap and, where available, embedding similarity. The hybrid score uses 75% cosine similarity and 25% lexical overlap. Up to five positively scored passages go to the answer generator.
3. The server checks that cited chunk IDs and quoted text match retrieved passages before returning a grounded answer. A citation opens the corresponding extracted page. This verifies where a quote came from. The analyst can inspect whether it supports the interpretation.
4. Summarization uses sections of the document and combines intermediate results. Translation and explanation can use a selected passage. The questions tool generates study Q&A. These operations have their own prompts and limits. A transcript explicitly saved from Audio uses the same document workflow. [Document processing](server/agents/ragAgent.ts) · [Citation viewer](src/components/SourceCitationViewer.tsx)

## Storage and identity

| Data | Location and behavior |
| --- | --- |
| Accounts and sessions | `users` and `sessions` in `datamind.sqlite`. Passwords use salted scrypt hashes. Sessions use random tokens with a seven-day expiry. HTTP accepts the bearer token or the HTTP-only, SameSite=Strict session cookie scoped to `/api`. The client keeps its bearer token in memory. A same-tab sign-in marker triggers cookie-based session restoration on reload. |
| File catalog and source data | `datasets`, `documents`, and `db_connections` hold ownership, profiles, versions, extracted text, chunks or schemas. Original uploads, cleaned CSVs and generated MP4s live under `uploads/`. Generated connection databases and the shared read-only retail sample live under the data root. File resolution uses expected local filenames and checks the stored record. |
| Work and communication | `tasks` holds run inputs, outcomes, timestamps and errors, including video job status. `chat_sessions` and `chat_messages` hold conversations and artifacts. `contact_messages` holds public inquiries. Incoming contact messages are stored locally. |
| Optional mirror | With a working `MONGODB_URI`, a fresh local database can hydrate records from MongoDB. Subsequent local writes queue mirror updates. An existing local database takes precedence on startup. A failed mirror write leaves the local record saved. File bytes must be backed up separately as part of the data directory. |
| Restart and recovery | SQLite snapshots are written to a temporary file and renamed into place. Startup marks interrupted running tasks failed, checks stored file paths after relocation, and recovers compatible older document records. Dataset profiles can be upgraded on read. When an expected file is missing, the UI distinguishes an available original from an unavailable cleaned copy. |

**Account boundary.** Private API handlers look up the session user and scope asset queries to that owner. The browser sends requests to the same origin. API writes carrying an Origin header are checked against the host. The transcription upgrade checks the browser origin and session cookie. The cookie's Secure flag follows Express's view of whether the request is HTTPS, which matters when configuring a TLS reverse proxy. [Session handling](server/auth.ts) · [WebSocket relay](server/liveTranscribe.ts)

## Provider behavior

| Operation | Preferred provider and offline behavior |
| --- | --- |
| Language and analytical tools | Gemini is the primary model. After a validated failure or a missing key, local Ollama can generate text and structured output. Exact statistics, cleaning, grouped charts and SQLite results are computed by the application. |
| Document Intelligence | Local MiniLM and compatible tagged indexes support semantic retrieval. Lexical search and extractive answers work without weights. Summaries, questions and explanations can use Ollama or source passages. M2M100 translates locally. |
| Transcription | Each audio window has a bounded lifetime. Sherpa produces local streaming results and Whisper.cpp can transcribe completed windows. Finalized segments survive provider failure. |
| Image animation | A durable, owner-scoped task records output and rendering mode. Gemini and optional ComfyUI produce generative video. FFmpeg provides labeled camera animation. |
| Failure recovery | Capability circuits suppress repeated failures. Credential and quota errors also cool down Gemini across capabilities. Recovery probes, capacity limits and cancellation are shared in the server gateway. |

Settings shows engine readiness and recent successful requests. A Gemini key remains optional. For the provider audit, provisioning, measured performance and verified feature coverage, see the [provider architecture](docs/AI_PROVIDER_ARCHITECTURE.md), [local setup](docs/LOCAL_MODEL_SETUP.md), [coverage matrix](docs/FALLBACK_FEATURE_MATRIX.md) and [test evidence](docs/PROVIDER_TEST_RESULTS.md).

**Python has two entry points.** `python_service/classifier.py` runs the lightweight, key-free classifier used by the optional workspace integration. `python_service/main.py` exposes a separate FastAPI application for orchestration, tabular processing, SQL validation and PDF retrieval. The Express workspace calls only the classifier endpoint. The broader service has its own trust boundary and does not inherit DataMind sessions. [Classifier](python_service/classifier.py) · [Standalone service](python_service/main.py)

## HTTP and WebSocket interfaces

Paths below are relative to `/api`. Braced alternatives stand for separate routes. Public routes cover health, contact, registration, login and demo entry. All workspace operations require a session.

| Area | Routes |
| --- | --- |
| Public and account | `GET /health` · `POST /contact` · `POST /auth/{register,login,demo,logout}` · `GET /auth/me` · `PATCH /auth/profile` · demo-only `POST /demo/seed` |
| Overview and History | `GET /overview` · `GET /tasks` with agent, offset, limit and optional focused task |
| Datasets | `GET /datasets` · `POST /datasets/upload` · `GET, PATCH, DELETE /datasets/:id` · `GET /datasets/:id/download` · `POST /datasets/:id/{recommend,clean-preview,clean}` |
| Charts | `POST /visualizations/build` · `POST /visualizations/prompt` |
| SQL | `GET /sql/connections` · `POST /sql/connections/{from-dataset,external}` · `DELETE /sql/connections/:id` · `POST /sql/{generate,review,execute}` |
| Documents | `GET /documents` · `POST /documents/{upload,from-text}` · `GET, DELETE /documents/:id` · `POST /documents/:id/{ask,summarize,translate,questions,explain}` |
| Chat | `GET /chat/sessions` · `GET /chat/sessions/:id/messages` · `DELETE /chat/sessions/:id` · `POST /chat/send` |
| Media | `WS /live-transcribe` · `POST /media/animate` · `GET /media/readiness` · `GET /media/jobs` · `GET /media/jobs/:id/video` |

## Local operation

From the project root, install the locked Node dependencies and start the full app. For a new local installation, copy the environment template once. The default address is `http://127.0.0.1:3000`.

```sh
npm ci
cp -n .env.example .env
npm run dev
```

For production, run `npm run build`, then `npm start`. The build emits browser assets. The server still runs TypeScript through `tsx`, including its dataset worker entry point. Keep `tsx` available in the deployed installation. It is currently listed in `devDependencies`. `npm run preview` serves the frontend build alone.

| Environment setting | Effect in this codebase |
| --- | --- |
| `HOST`, `PORT` | HTTP bind address and port. Defaults are `127.0.0.1` and `3000`. |
| `DATAMIND_DATA_DIR` | Root for metadata and files. Defaults to `data/` under the process working directory. Set an absolute persistent path for deployment. |
| `GEMINI_API_KEY` | Optional server-side credential for cloud inference. The local data workflows and Pip can run without it. |
| `GEMINI_TEXT_MODEL`, `GEMINI_FALLBACK_TEXT_MODEL` | Text model IDs. Code defaults are `gemini-4-hydrogen` and `gemini-3.5-flash-lite`. Availability depends on the Gemini project and its model access. |
| `GEMINI_TRANSCRIPTION_MODEL`, `GEMINI_VIDEO_MODEL` | Defaults are `gemini-3.5-transcribe-live` and `gemini-omni-1.2-flash`. The embedding model is fixed in code as `gemini-embedding-2`. |
| `MONGODB_URI`, `PYTHON_AI_SERVICE_URL` | Enable the optional MongoDB record mirror or identify the classifier service. Unset values select the local-only store and built-in routing paths. |
| `NODE_ENV`, `DISABLE_HMR`, `APP_URL` | Production mode or the `--production` startup flag selects static assets. `DISABLE_HMR=true` disables development hot reload and file watching. `APP_URL` is in the example environment file and has no current application reader. |

The optional classifier can run in a Python virtual environment from the project root.

```sh
python -m pip install "fastapi>=0.115" "uvicorn>=0.30" "pydantic>=2"
python -m uvicorn classifier:app --app-dir python_service --host 127.0.0.1 --port 8000
```

Point `PYTHON_AI_SERVICE_URL` at `http://127.0.0.1:8000` and restart DataMind to enable it. [Npm scripts](package.json) · [Environment template](.env.example) · [Build configuration](vite.config.ts)

## CI/CD and release

### Checks that exist today

| Command | What a pass establishes |
| --- | --- |
| `npm run lint` | TypeScript checks the project with `tsc --noEmit`. The script is a type check. |
| `npm test` | Vitest exercises agent logic, data transformations, retrieval and citations, chat asset resolution, Gemini failure handling, legacy profiles and file relocation. |
| `npm run test:workflows` | Starts a real server on loopback with temporary storage and external integrations disabled. It exercises authenticated APIs, original/cleaned exports, six chart types, SQL, failure history, a 16,000-row input, session revocation, demo isolation, restart persistence and recovery. |
| `npm run build` | Vite bundles the browser, including separately cacheable Three.js modules. It produces the static portion of a release. |

**Verification for this document.** Type checking passed, all 33 Vitest cases across six files passed, the isolated workflow suite passed, and the production build completed in a temporary output directory. Browser, accessibility, mascot and provider checks have separate historical evidence. That evidence includes simulated video generation and emulated touch. The commands above do not reproduce physical-device or paid-provider results. [Workflow test](tests/workspace-flow.mjs) · [Workspace verification](VERIFICATION.md) · [Mascot verification](src/mascot/README.md)

### Proposed automated pipeline

The following stages specify a provider-neutral pipeline. They can be implemented once the repository host, deployment target, artifact store and release credentials are chosen. No release was performed as part of this document.

| Trigger and stage | Action | Gate or output |
| --- | --- | --- |
| Pull request · install | Use a clean runner and the checked-in `package-lock.json`. Pin a Node release supported by the locked toolchain, for example a specific Node 24.x patch. Run `npm ci`. | Reproducible dependency installation. Ordinary CI runs use synthetic data and require no provider credentials. |
| Pull request · verify | Run the four checks above. Allow loopback networking for the workflow suite. Add a browser smoke test against `npm start` with an isolated data directory for door → welcome → demo → CSV preview. | A failed type check, test, build, or smoke test blocks promotion. The browser smoke job is proposed automation. |
| Accepted change or release tag · package | Package the tested `dist/`, `server.ts`, `server/`, `models/` manifests and worker code, Python helper, package manifests, and the Node runtime dependencies used at startup. Include `tsx`, the SQL.js WASM asset, and worker entry files. Identify the package by commit and checksum. Keep runtime data and secrets outside it. | One immutable release artifact for staging and production. Include the Python service as a separately versioned artifact only when deploying it. |
| Staging · start and exercise | Start the artifact against a staging volume. Check `GET /api/health`, then create an isolated demo, upload a fixture, preview a clean, and execute a known read-only query. Check the WebSocket upgrade through the deployment proxy. Run a separately credentialed provider check if the release depends on that integration. | Verify both application behavior and integration paths. A green health response alone cannot establish model access or successful transcription. |
| Production · promote | Promote the same tested artifact. Quiesce the previous writer, take a consistent snapshot of the complete data directory, then start the new version with the production volume and environment. Configure the HTTPS proxy for same-origin requests and WebSocket upgrades. Verify cookie security at the actual TLS boundary. | Record the artifact ID and backup point. Confirm health, a signed-in read, and access to a previously stored file before declaring success. |
| Failed release · roll back | Stop the new writer and select the previous artifact. Reuse the current volume if its format is compatible. If the release changed stored data incompatibly, assess writes since the backup before restoring the coordinated database-and-files snapshot. | Repeat the same authenticated smoke check and verify a pre-release file opens. Restoring an older snapshot can discard newer user work. |

The release constraint that matters most is the storage model. A static upload of `dist/` cannot run the API, SQL workers or WebSocket relay. A database-only backup cannot restore uploaded CSVs, documents or generated media. A release is usable when the server, browser assets, worker files and persistent volume work together.
