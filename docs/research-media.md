# Local speech and video

On the tested Apple M4 with 16 GiB unified memory, the provisioned CPU recognizers transcribed English speech through both Media Studio inputs. FFmpeg rendered a playable video from a still image. Prompt-directed local video generation requires a compatible ComfyUI workflow, model and sufficient GPU memory.

## Installation

Use Python 3.12 with venv/pip, CMake, a C++17 compiler and FFmpeg built with the libx264 encoder. The media test also uses ffprobe. On macOS the command-line developer tools supply the compiler. The following commands run from the project root on macOS or Linux. Provisioning uses the network once. The application launches each recognizer on demand.

```sh
python3.12 scripts/provision-media.py all
ffmpeg -hide_banner -encoders | grep libx264
npm run build
node tests/media-workflow.mjs
npm start
```

For a smaller installation pass `whisper` or `sherpa` to the provisioning script. The default model directory is `data/models/media`. Set `DATAMIND_MEDIA_DIR` in both provisioning and the server environment to keep weights elsewhere. The pinned tiny.en weights, Zipformer encoder/decoder/joiner and vocabulary each have a verified SHA-256 in the provisioning script. It builds whisper.cpp on the target CPU and installs Sherpa and NumPy into a private venv. The script uses POSIX binary paths. Windows users can use WSL or provide paths to their own installed tools.

| Server setting | Default or purpose |
| --- | --- |
| `WHISPER_BIN`, `WHISPER_MODEL` | `bin/whisper-cli` and `ggml-tiny.en.bin` under the model directory |
| `WHISPER_LANGUAGE` | English (`en`). Another language requires matching multilingual GGML weights. |
| `SHERPA_PYTHON`, `SHERPA_MODEL_DIR` | `venv/bin/python` and `sherpa` under the model directory |
| `FFMPEG_BIN` | `ffmpeg` on PATH |
| `COMFYUI_URL`, `COMFYUI_WORKFLOW` | Optional loopback server URL and absolute path to a trusted ComfyUI API-format JSON graph |

## Repository decisions

| Ref | Source and license | Decision and operating requirements |
| --- | --- | --- |
| 5 | [darknoon/audio-skills local-transcribe at bfcdbfd](https://github.com/darknoon/audio-skills/tree/bfcdbfd342884e8ecb56173524c8aee340fbf7f6/skills/local-transcribe) | Verified the actual skill and its FFmpeg/Whisper command-line workflow. Installed the pinned skill into the local Codex skills directory with the system skill installer. Upstream also ships a distinct Gemini skill. No root license file was identified for this skill repository. The app uses its own adapter. |
| 7 | [Comfy CLI skill at 60bff06](https://github.com/Comfy-Org/comfy-cli/tree/60bff060da408824f742b97510fa7b538bda422b/comfy_cli/skills/comfy) · [GPL-3.0 license](https://github.com/Comfy-Org/comfy-cli/blob/60bff060da408824f742b97510fa7b538bda422b/LICENSE) | Examined workspace, launch and workflow management. Installed the pinned `comfy` skill through the same installer. The operator can also launch a standalone ComfyUI checkout. Neither agent skill runs inside DataMind. |
| 24 | [Sherpa ONNX implementation and examples](https://github.com/k2-fsa/sherpa-onnx/tree/v1.12.39/python-api-examples) · [Apache-2.0 English model](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17/tree/d42f2d9f7ca24806fb667456a18a9f1b60f70d16) | CPU online transducer accepts incremental 16 kHz frames. Python sherpa-onnx 1.12.39, NumPy 2.2.6 and the 20M int8 English model use two CPU threads. The shared worker keeps each stream separate and unloads after 90 seconds idle. Runtime and selected model carry Apache-2.0. |
| 25 | [whisper.cpp source v1.8.3](https://github.com/ggml-org/whisper.cpp/tree/2eeeba56e9edd762b4b38467bab96c2517163158) · [MIT model snapshot](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1) | The MIT CLI transcribes 16 kHz mono WAV in a separate CPU process. Tiny.en offers a small English batch option. Private temporary audio and text are removed after each window. Transcription accuracy varies with language, noise and model size. |
| 26 | [ComfyUI queue, history and output APIs](https://github.com/Comfy-Org/ComfyUI/blob/77a66bf383752e8de414fded865bbe72d27e7e7f/server.py) · [GPL-3.0](https://github.com/Comfy-Org/ComfyUI/blob/77a66bf383752e8de414fded865bbe72d27e7e7f/LICENSE) | Separate loopback renderer for an operator-supplied, self-contained image-to-video API graph. The adapter uses a single submission, polls its own prompt ID, and fetches only its output MP4. Readiness checks the graph against installed local nodes and enumerated model choices, plus the accelerator reported by the running service. |
| 27 | [LTX-Video model and license notes](https://github.com/Lightricks/LTX-Video#license) · [LTX weights card](https://huggingface.co/Lightricks/LTX-Video/tree/8984fa25007f376c1a299016d0957a37a2f797bb) | An optional prompt-conditioned image model with several sizes and distilled variants. Source is Apache-2.0. Weights use separate release-specific licenses. Use the license shipped with the chosen checkpoint. The ComfyUI adapter can host a suitable graph without a second Python diffusion stack in the web process. |
| 28 | [Wan2.1 inference and hardware requirements](https://github.com/Wan-Video/Wan2.1) · [Apache-2.0 I2V-14B-480P weights](https://huggingface.co/Wan-AI/Wan2.1-I2V-14B-480P/tree/6b73f84e66371cdfe870c72acd6826e1d61cf279) | Genuine image conditioning, with separate text encoder, vision encoder and VAE. Wan's 8.19 GB memory example applies to the 1.3B text-to-video model. The 14B FP16 image-to-video diffusion weights alone exceed this test machine's 16 GiB. |
| 29 | [FFmpeg zoompan](https://ffmpeg.org/ffmpeg-filters.html#zoompan) · [FFmpeg licensing](https://ffmpeg.org/legal.html) | A bounded CLI render zooms into the supplied image. It works independently of diffusion models, produces H.264/MP4 and cannot synthesize object motion from a prompt. FFmpeg's base licensing is LGPL-2.1-or-later. Enabling libx264 requires a GPL build. The tested local binary was built with GPL support. |

## Configuring genuine local video

1. On a machine suitable for the chosen image model, install the appropriate PyTorch build following the ComfyUI manual installation instructions. Check out ComfyUI revision `77a66bf383752e8de414fded865bbe72d27e7e7f`, install its requirements in its own venv, then launch `python main.py --listen 127.0.0.1 --port 8188`. Keep API nodes and cloud prompt extension out of the workflow for offline operation. [ComfyUI installation](https://github.com/Comfy-Org/ComfyUI/tree/77a66bf383752e8de414fded865bbe72d27e7e7f#manual-install-windows-linux)
2. Load the pinned native Wan 2.1 workflow into ComfyUI and install the four files below from the same pinned repository snapshot. Put each in the indicated directory inside the ComfyUI workspace. The original Wan and repackaged files are labeled Apache-2.0. [Native Wan I2V template](https://github.com/Comfy-Org/workflow_templates/blob/5a0d3d5fe921e72d3dfcaa6627f45ee95bacd150/templates/image_to_video_wan.json) · [Pinned model files](https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/tree/d6258323e18f14c60d37899da97ca555f3118259/split_files)

   | Directory inside `models/` | Filename |
   | --- | --- |
   | `diffusion_models` | `wan2.1_i2v_480p_14B_fp16.safetensors` |
   | `text_encoders` | `umt5_xxl_fp8_e4m3fn_scaled.safetensors` |
   | `vae` | `wan_2.1_vae.safetensors` |
   | `clip_vision` | `clip_vision_h.safetensors` |

3. Run the graph once in ComfyUI with a test image and a prompt, selecting MP4/H.264 in SaveVideo node 56. Confirm that the local server writes a playable MP4 and that generation fits its GPU memory and the five-minute request budget. Enable ComfyUI's developer options if needed and export in **API format**. The export is a JSON object keyed by node ID, with `class_type` and `inputs` on each node.
4. In the exported graph replace these input values with the exact quoted strings below. Preserve all other nodes, connections and model names. Keep the negative prompt in node 7. Each placeholder occupies the entire value. DataMind supplies the appropriate JSON numeric or string type when submitting the workflow.

   | Input in the pinned template | Placeholder |
   | --- | --- |
   | `52.inputs.image` | `$DATAMIND_IMAGE` |
   | `6.inputs.text` | `$DATAMIND_PROMPT` |
   | `50.inputs.width`, `50.inputs.height` | `$DATAMIND_WIDTH`, `$DATAMIND_HEIGHT` |
   | `50.inputs.length` | `$DATAMIND_FRAMES` |
   | `55.inputs.fps` | `$DATAMIND_FPS` |

5. Supply both settings and restart DataMind. For example, `COMFYUI_URL=http://127.0.0.1:8188` and `COMFYUI_WORKFLOW=/srv/datamind/models/wan-i2v-api.json`. Readiness checks `/object_info` for installed local node/model names and `/system_stats` for a recognized non-CPU accelerator with reported memory. The native Wan FP16 template also requires enough addressable RAM/VRAM for its checkpoint. These checks cannot predict peak runtime memory or speed. Confirm an actual render from Media Studio under the **ComfyUI (local)** label. The adapter supports PNG/JPEG/WebP input, requests 768×432 or 432×768, 24 fps and a model-compatible 8k+1 frame count. Model constraints may round the requested duration slightly. The graph must save MP4 to its local output directory. ComfyUI independently retains uploaded input and queue history according to the operator's policy.

## Runtime and recovery

- Mic audio uses Gemini Live, Sherpa, then Whisper. Files use Gemini Live, Whisper, then Sherpa. The original credential/origin checks apply to the WebSocket. Each socket has a private 16 kHz PCM window, a 45-second backlog bound and a 30-minute lifetime. Silence or 12 seconds closes a window. On interruption the next provider receives only the active window. Committed segment IDs prevent duplicate final lines. The file feed can resume from the last acknowledged position. Live mic audio lost during a browser disconnection cannot be recreated.
- Video uses Gemini, the configured local workflow, then CPU FFmpeg. A lost cloud reply can mean that Gemini already accepted the request. In that case only camera motion can take over. The server keeps one durable owner-bound job for each request key and binds that key to the image and options. Interrupted tasks remain visible and terminal after restart. Outputs are written atomically and access is owner-scoped.
- Readiness checks use a 30-second cache. Authenticated clients can inspect `GET /api/media/readiness`. File/stream/video results include the actual provider, and local camera motion has its own mode. The gateway bounds concurrency, applies provider deadlines and cools down failed providers.
- The default speech weights cover English. Uploaded audio plays through the browser decoder in real time. There is no diarization, translation or speaker-identity inference in the local speech path.

## Measured verification

Apple M4, 16 GiB unified memory, CPU inference, 11-second English JFK fixture from whisper.cpp, two processing threads. ASCII-case-folded word error was scored against the 22-word spoken reference, excluding punctuation. Timings here cover processing after buffered audio is supplied. A live microphone also waits for the speaker.

| Path | Observed result |
| --- | --- |
| Readiness | 113 ms on an initialized filesystem; first isolated import probe 1.73 s. |
| Whisper tiny.en | 1.22–1.38 s per 11-second sample through the gateway. Independent CLI peak RSS 175 MiB. 0/22 word errors on this recording. |
| Sherpa Zipformer int8 | 0.70 s including worker initialization, 0.24 s with a warm worker. Independent process peak RSS 188 MiB. 4/22 word errors (18.2%) on this recording. WebSocket sample with 8192-byte frames emitted 36 nonempty partials and one final. |
| FFmpeg 8.1.2 | 0.23 s for a 5-second fixture, 107,176 bytes. ffprobe verified 640×360 H.264, 120 frames, 24 fps, 5.000 s. Chrome decoded and played the output. |
| Disk | Approx. 297 MiB allocated for binaries, English weights, sample and the dedicated Python environment together on this machine. |

`tests/media-live-recovery.test.ts` disconnected a simulated Gemini stream after partial text and verified that real Sherpa replayed the same recorded audio and supplied the final words. That case skips when local weights are absent. `tests/media-readiness.test.ts` checks mocked accelerator, model and memory availability. `tests/media-fallback.test.ts` simulates an interrupted primary audio provider and checks replay order. `tests/media-video-recovery.test.ts` mocks Gemini/Comfy transport and asserts a single ID-bound generative submission, output validation and suppression after ambiguous cloud acceptance. These tests exercise protocol behavior. The mocked video payload has only the container structures needed for the contract test.

`node tests/media-workflow.mjs` ran real local transcription and FFmpeg with an empty Gemini key and off-loopback Node sockets blocked. It exercised authenticated HTTP/WebSocket paths, fidelity, segment finalization, duplicate concurrent requests, key/input mismatch, cross-user isolation and recovery after restart. A separate production Chrome run exercised actual file decoding, the microphone capture path using a controlled prerecorded input, and browser playback of the generated local video. The single speech fixture gives a reproducible smoke measure. It does not estimate multi-speaker, noisy or multilingual accuracy. A separate live Gemini test finalized the published recording through the cloud streaming adapter in 14.47 s including real-time-paced input. Gemini alone handled that test. Paid Gemini video and a real diffusion-model ComfyUI render were not verified on this host.

An active ComfyUI render can finish on its external daemon after the DataMind caller disconnects. DataMind removes its queued prompt by ID where possible and discards a cancelled result. A global device interrupt could terminate another operator’s job and is therefore excluded.
