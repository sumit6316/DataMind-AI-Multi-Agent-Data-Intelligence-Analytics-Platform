# Run DataMind with local inference

Use a supported Node release for the lockfile and test runner, such as Node 24 LTS. This checkout was also exercised with Node 25.2.1. From the project root, install dependencies and build the app.

```sh
npm ci
npm run build
npm start
```

The default URL is [localhost:3000](http://localhost:3000). For a fresh checkout, copy `.env.example` to `.env`. Leave `GEMINI_API_KEY` blank for local-only operation. To test a configured checkout without editing its credentials, start it with `GEMINI_API_KEY='' npm start`. Set a unique `DATAMIND_DATA_DIR` when testing against disposable records. Set `MONGODB_URI=''` and `PYTHON_AI_SERVICE_URL=''` to keep those optional services out of an offline run.

## Language generation

Install Ollama for your OS. Start one instance bound to loopback, with one loaded model, one parallel request and cloud models disabled. If Ollama already runs as a desktop service, use its existing instance and apply equivalent limits through its service configuration. [Ollama installation](https://github.com/ollama/ollama)

```sh
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 ollama serve
```

In a second terminal, provision and verify the pinned model. The download happens once. Starting DataMind or opening Settings checks readiness without downloading anything.

```sh
node scripts/provision-llm.mjs
node scripts/benchmark-local-llm.mjs
```

The default Qwen3 0.6B Q4_K_M download is about 523 MB. The exact manifest digest is in [models/llm.json](../models/llm.json). The measured running allocation on the reference Mac was 788 MiB. The adapter bounds context to 4,096 tokens and output to 768 tokens. Hardware acceleration is selected by Ollama. CPU hosts can run the model with higher latency. For another installed local model, set `DATAMIND_OLLAMA_MODEL` to its exact tag and `DATAMIND_OLLAMA_DIGEST` to its local manifest SHA-256. `DATAMIND_OLLAMA_URL` must be an HTTP loopback origin. `DATAMIND_OLLAMA_DISABLED=1` disables the LLM independently of the document and speech models.

## Document models and SQL

```sh
npm ci --prefix models/nlp
node models/nlp/provision.mjs embedding translation
node models/nlp/verify.mjs
python3 -m venv .venv
.venv/bin/python -m pip install -r python_service/requirements-sql.txt
```

MiniLM needs about 23 MiB of model files. The M2M100 translation files total about 610 MiB, and its worker peaked at 2,440 MiB RSS on a repeat run. Allow at least 2.5 GiB for the process, plus headroom for the OS, workspace and any resident LLM. Each model can be provisioned separately. The manifest pins upstream revisions, sizes and file checksums. Keep the folder layout intact when transferring verified files to an air-gapped machine. Override the default model weight directory with `DATAMIND_NLP_MODELS`. The English winkNLP model ships with the root npm dependencies. SQLGlot 28.10.1 requires no model. Point `DATAMIND_PYTHON` at the virtual environment executable on hosts with a different directory layout. [Model manifest](../models/nlp/manifest.json) · [SQL setup](research-analytics.md)

## Speech and video

Provision with Python 3.12, CMake and a C/C++ compiler. Install FFmpeg and ffprobe with an H.264 encoder. Tested on macOS arm64.

```sh
python3.12 scripts/provision-media.py all
ffmpeg -hide_banner -encoders
node tests/media-workflow.mjs
```

The speech script can provision only `whisper` or `sherpa`. The default English weights and binary paths are under `data/models/media`. Override the root using `DATAMIND_MEDIA_DIR`. Settings reports Whisper and Sherpa separately. FFmpeg camera motion needs no model. Microphone capture requires browser permission and a secure origin such as localhost.

Generative video requires a separately provisioned ComfyUI instance, model weights, a compatible GPU and an image-to-video API-format workflow. Set `COMFYUI_URL` to its loopback origin and `COMFYUI_WORKFLOW` to the trusted local workflow file. Select the correct licensed checkpoint for the operator's use. The media review documents the inputs, output nodes and operational prerequisites. [Media setup and evidence](research-media.md)

## Runtime checks

Open Settings → Server integrations → Capability status. An installed model can still fail on a particular input. The panel distinguishes recent validated runs from models waiting for a first request. The [feature matrix](FALLBACK_FEATURE_MATRIX.md) describes reduced modes. Use the [verification report](PROVIDER_TEST_RESULTS.md) to reproduce synthetic, isolated integration checks. Keep deployment model caches, uploaded files and private SQL databases out of version control.
