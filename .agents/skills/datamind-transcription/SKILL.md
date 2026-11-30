---
name: datamind-transcription
description: Maintain DataMind microphone and uploaded audio transcription, partials, finals or reconnection.
---

# Transcription

Trace server/liveTranscribe.ts and server/providers/transcriptionProvider.ts alongside MediaStudioView.tsx. Use authenticated same-origin WebSockets, bounded mono 16 kHz PCM windows, Sherpa for streaming and Whisper.cpp for completed windows. Provision via scripts/provision-media.py.

Scope segment IDs to the recording session. Commit a final once and discard obsolete interim results. Keep per-connection buffers bounded, release workers on abort and retain completed transcript text on disconnect.

Run tests/media-fallback.test.ts and node tests/media-workflow.mjs. Verify actual audio, segment ordering, socket interruption and owner isolation. Measure warm/cold processing against audio duration.
