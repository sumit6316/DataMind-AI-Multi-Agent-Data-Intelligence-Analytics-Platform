# DataMind — AI-Powered Multi-Agent Data Intelligence Platform

**Tagline:** Your Data. Our Intelligence.

DataMind acts as a virtual data analyst powered by five specialized AI agents:

1. **Data Cleaning Agent** (`server/agents/cleaningAgent.ts`) — CSV parsing, schema & column profiling, missing-value detection/imputation (`drop_rows`, `fill_mean`, `fill_median`, `fill_mode`, `fill_constant`), duplicate removal, type standardization, `1.5×IQR` outlier handling, before-and-after quality scoring, and cleaned CSV export.
2. **Visualization Agent** (`server/agents/visualizationAgent.ts`) — Interactive Bar, Line, Pie, Scatter, Histogram, and Box Plot generation with manual controls (axes, aggregation, filtering, sorting, labels, color palettes, SVG/CSV export) and provider-routed natural-language charts.
3. **SQL Agent** (`server/agents/sqlAgent.ts`) — Schema introspection, CSV-to-SQLite table registration, external read-only DDL schema configuration, natural-language-to-SQL via Gemini, local Ollama or schema rules, strict read-only `SELECT`/`WITH` validation guard, query explanation, optimization tips, and tabular execution.
4. **RAG Document Agent** (`server/agents/ragAgent.ts`) — PDF/TXT/MD text extraction via `unpdf`, sliding-window chunking, revision-tagged Gemini or local MiniLM embeddings, cosine + lexical retrieval, grounded Q&A with chunk citations, summarization, translation, question generation, and highlighted passage explanation.
5. **AI Orchestrator** (`server/agents/orchestrator.ts`) — Interprets conversational user requests, inspects attached datasets/documents/databases, routes execution to the right specialized agent, records task status, and returns interactive artifacts inside the chat feed.

---

## Architecture

The public entrance features Pip, a procedural Three.js mascot with a clickable studio door. The [component guide](src/mascot/README.md) covers embedding, controls, rendering and animation.

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4, Recharts, Lucide React
- **Backend Application & Agent Runtime:** Node.js, Express, `ws`, `tsx`, `sql.js` (local SQLite persistence + live sandbox SQL execution), MongoDB (`MONGODB_URI` hydration & write-through mirroring), `@google/genai` (`gemini-4-hydrogen`, `gemini-embedding-2`, `gemini-omni-1.2-flash`, `gemini-3.5-transcribe-live`)
- **Python AI Microservice (Optional Standalone):** FastAPI + LangGraph (`StateGraph`) service in `python_service/` (`main.py`, `agents/orchestrator.py`, `agents/specialized_agents.py`, `requirements.txt`) for Pandas / PyMuPDF / Scikit-learn / LangGraph execution.

---

## Setup & Execution

### 1. Environment Variables

For a new installation, create `.env` from the template. Gemini is optional. Local model setup and the exact operations available on a fresh installation are documented in the [setup guide](docs/LOCAL_MODEL_SETUP.md) and [coverage matrix](docs/FALLBACK_FEATURE_MATRIX.md).

```bash
cp -n .env.example .env
```

Variables:
- `GEMINI_API_KEY` — Server-side Gemini API key (never exposed to browser).
- `MONGODB_URI` enables an optional database record mirror. A fresh local database can load existing mirrored records. Subsequent restarts open the saved local database. Uploaded files and generated media stay on the server. Back up the complete `data` directory to retain them.
- `PYTHON_AI_SERVICE_URL` optionally supplies AI Chat classification through a loopback HTTP(S) service. DataMind sends the current chat message to its `/classify` endpoint and rejects redirects. Workspace tools execute on the DataMind server.
- `GEMINI_TEXT_MODEL`, `GEMINI_FALLBACK_TEXT_MODEL`, `GEMINI_TRANSCRIPTION_MODEL` and `GEMINI_VIDEO_MODEL` can select models accessible to your Gemini project.
- `DATAMIND_DATA_DIR` overrides the local data directory. `HOST` and `PORT` override the default loopback address and port 3000.

### 2. Install & Run (Full-Stack App on Port 3000)

```bash
npm install
npm run dev
```

With dependencies and Ollama installed, `npm run start:all` starts the full-stack app and Ollama together. It reuses running services. Ctrl+C stops the services started by that command.

For production build and start:

```bash
npm run build
npm start
```

### 3. Run Automated Tests

```bash
npm test
npm run lint
npm run test:workflows
```

### 4. Optional Python classifier

For AI Chat's local classifier, set `PYTHON_AI_SERVICE_URL=http://127.0.0.1:8000` on the DataMind server. The classifier accepts request text and returns an agent name. It uses local intent rules and requires no API key. Run the following commands from the project root with a Python virtual environment active.

```bash
python -m pip install "fastapi>=0.115" "uvicorn>=0.30" "pydantic>=2"
python -m uvicorn classifier:app --app-dir python_service --host 127.0.0.1 --port 8000
```

---

## REST & WebSocket API Reference

### Authentication & Public
- `GET /api/health` — Server and capability-specific provider readiness
- `POST /api/contact` — Submit public contact inquiry
- `POST /api/auth/register` — Create user account (`scrypt` salted hash + Bearer session)
- `POST /api/auth/login` — Sign in with email & password
- `POST /api/auth/demo` — Enter clearly labelled Demo Mode with sample datasets, SQLite DB, and PDF brief
- `POST /api/auth/logout` — Revoke active session token
- `GET /api/auth/me` — Fetch authenticated user profile
- `PATCH /api/auth/profile` — Update display name

### Workspace, Agents & Media Studio

The browser uses a same-origin HTTP-only session cookie. HTTP API clients can also authenticate with a bearer token.
- `GET /api/overview` — Dataset counts, quality summaries, recent documents, recent tasks
- `GET /api/datasets` | `POST /api/datasets/upload` | `GET /api/datasets/:id` | `DELETE /api/datasets/:id`
- `POST /api/datasets/:id/recommend` — Validated cleaning recommendations from Gemini, Ollama or measured profile rules
- `POST /api/datasets/:id/clean-preview` computes the impact without modifying the dataset.
- `POST /api/datasets/:id/clean` — Execute selectable cleaning rules & compute before/after report
- `GET /api/datasets/:id/download` — Download cleaned or original CSV
- `POST /api/visualizations/build` — Compute chart series from manual config
- `POST /api/visualizations/prompt` — Generate chart config + series from natural language
- `GET /api/sql/connections` | `POST /api/sql/connections/from-dataset` | `POST /api/sql/connections/external` | `DELETE /api/sql/connections/:id`
- `POST /api/sql/generate` — Generate validated read-only SQL + explanation + tips
- `POST /api/sql/execute` — Execute read-only `SELECT`/`WITH` query
- `GET /api/documents` | `POST /api/documents/upload` | `POST /api/documents/from-text` | `GET /api/documents/:id` | `DELETE /api/documents/:id`
- `POST /api/documents/:id/ask` | `POST /api/documents/:id/summarize` | `POST /api/documents/:id/translate` | `POST /api/documents/:id/questions` | `POST /api/documents/:id/explain`
- `POST /api/media/animate` — Create an owned MP4 job using Gemini, local ComfyUI or labeled FFmpeg camera motion
- `GET /api/media/jobs` lists recent video jobs. `GET /api/media/jobs/:id/video` serves completed media to its owner.
- `WS /api/live-transcribe` streams real-time 16 kHz PCM audio using the browser session cookie and same-origin validation.
- `GET /api/chat/sessions` | `GET /api/chat/sessions/:id/messages` | `POST /api/chat/send` | `DELETE /api/chat/sessions/:id`
- `GET /api/tasks` — Auditable execution log across all agents
