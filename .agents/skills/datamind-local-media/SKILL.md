---
name: datamind-local-media
description: Change image-to-video generation, camera motion, cancellation or media job persistence in DataMind.
---

# Local Media

Read server/providers/videoProvider.ts, mediaReadiness.ts and the /media routes in server/routes/api.ts. Use a trusted loopback ComfyUI workflow for generative motion or FFmpeg for basic camera motion. Keep provider and render mode on the result.

Validate image type, size, output container and job ownership. Use one durable task per idempotency key. Handle ambiguous submissions without launching another diffusion job. Limit concurrency, frame size and duration.

Run tests/media-fallback.test.ts and node tests/media-workflow.mjs. Inspect the real clip with ffprobe, submit duplicates, restart during work and check that only the owner can download.
