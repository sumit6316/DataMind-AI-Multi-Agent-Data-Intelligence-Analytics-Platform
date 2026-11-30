import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import {
  animateImageWithOmniFlash,
  isGeminiConfigured,
} from '../lib/gemini.ts';
import { runCapability } from './providerGateway.ts';
import {
  comfyUrl,
  ffmpegBin,
  getMediaReadiness,
  readComfyGraph,
} from './mediaReadiness.ts';

const execute = promisify(execFile);
export interface VideoInput {
  image: Buffer;
  mimeType: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
}
export interface VideoResult {
  bytes: Buffer;
  provider: 'gemini' | 'comfyui' | 'ffmpeg';
  mode: 'generative' | 'camera-motion';
  interactionId: string;
}
const MAX_VIDEO = 64 * 1024 * 1024;
export function imageCodec(image: Buffer, type: string) {
  if (
    type === 'image/png' &&
    image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  )
    return 'png';
  if (
    type === 'image/jpeg' &&
    image[0] === 255 &&
    image[1] === 216 &&
    image[2] === 255
  )
    return 'mjpeg';
  if (
    type === 'image/webp' &&
    image.toString('ascii', 0, 4) === 'RIFF' &&
    image.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'webp';
  throw new Error('Choose a valid PNG, JPEG, or WebP image.');
}
// Verify file structure and a video track before publishing upstream bytes.
function boxes(data: Buffer) {
  const result = new Map<string, Buffer[]>();
  for (let offset = 0; offset < data.length; ) {
    if (offset + 8 > data.length) throw new Error('Truncated MP4 box.');
    let length = data.readUInt32BE(offset),
      header = 8;
    if (length === 1) {
      if (offset + 16 > data.length) throw new Error('Truncated MP4 box.');
      length = Number(data.readBigUInt64BE(offset + 8));
      header = 16;
    }
    if (length === 0) length = data.length - offset;
    if (
      !Number.isSafeInteger(length) ||
      length < header ||
      length > data.length - offset
    )
      throw new Error('Invalid MP4 length.');
    const id = data.toString('ascii', offset + 4, offset + 8);
    const grouped = result.get(id) ?? [];
    if (grouped.length > 4096 || result.size > 1024)
      throw new Error('Unexpected MP4 structure.');
    grouped.push(data.subarray(offset + header, offset + length));
    result.set(id, grouped);
    offset += length;
  }
  return result;
}
export function validateVideo(value: VideoResult) {
  const b = value.bytes;
  if (
    !Buffer.isBuffer(b) ||
    b.length < 32 ||
    b.length > MAX_VIDEO ||
    b.toString('ascii', 4, 8) !== 'ftyp'
  )
    throw new Error('Invalid MP4 output.');
  const top = boxes(b),
    movie = top.get('moov')?.[0];
  const videoTrack =
    movie &&
    boxes(movie)
      .get('trak')
      ?.some((track) =>
        boxes(track)
          .get('mdia')
          ?.some((media) =>
            boxes(media)
              .get('hdlr')
              ?.some((handler) => handler.toString('ascii', 8, 12) === 'vide'),
          ),
      );
  if (!videoTrack || !top.get('mdat')?.some((data) => data.length > 0))
    throw new Error('Missing video track or frames.');
  return value;
}
export async function renderCameraMotion(
  input: VideoInput,
  signal: AbortSignal,
): Promise<VideoResult> {
  const codec = imageCodec(input.image, input.mimeType);
  const [w, h] = input.aspectRatio === '9:16' ? [360, 640] : [640, 360];
  const seconds = parseInt(input.duration, 10),
    fps = 24,
    frames = seconds * fps;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'datamind-video-'));
  try {
    const src = path.join(dir, 'input'),
      dest = path.join(dir, 'result.mp4');
    await writeFile(src, input.image, { mode: 0o600 });
    const filter = `scale=${w * 2}:${h * 2}:force_original_aspect_ratio=decrease,pad=${w * 2}:${h * 2}:(ow-iw)/2:(oh-ih)/2,setsar=1,zoompan=z='1+0.08*on/${frames}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=${w}x${h}:fps=${fps},format=yuv420p`;
    await execute(
      ffmpegBin(),
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-max_pixels',
        '40000000',
        '-threads',
        '2',
        '-f',
        'image2pipe',
        '-c:v',
        codec,
        '-i',
        src,
        '-an',
        '-filter_threads',
        '2',
        '-vf',
        filter,
        '-frames:v',
        String(frames),
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-threads',
        '2',
        '-movflags',
        '+faststart',
        dest,
      ],
      { signal, timeout: 60000, maxBuffer: 65536 },
    );
    return {
      bytes: await readFile(dest),
      provider: 'ffmpeg',
      mode: 'camera-motion',
      interactionId: randomUUID(),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
async function comfy(
  input: VideoInput,
  signal: AbortSignal,
): Promise<VideoResult> {
  const base = comfyUrl()!,
    graph = await readComfyGraph();
  const ext =
    input.mimeType === 'image/jpeg' ? 'jpg' : input.mimeType.split('/')[1];
  const name = 'datamind-' + randomUUID() + '.' + ext;
  const form = new FormData();
  form.append(
    'image',
    new Blob([new Uint8Array(input.image)], { type: input.mimeType }),
    name,
  );
  form.append('type', 'input');
  async function call(route: string, opts: RequestInit = {}) {
    const r = await fetch(base + route, { ...opts, signal, redirect: 'error' });
    if (!r.ok)
      throw new Error('Local video service could not process this workflow.');
    return r;
  }
  const uploaded = await (
    await call('/upload/image', { method: 'POST', body: form })
  ).json();
  if (uploaded.name !== name)
    throw new Error('Unexpected ComfyUI input reference.');
  const landscape = input.aspectRatio === '16:9';
  const params: Record<string, string | number> = {
    $DATAMIND_IMAGE: name,
    $DATAMIND_PROMPT: input.prompt,
    $DATAMIND_WIDTH: landscape ? 768 : 432,
    $DATAMIND_HEIGHT: landscape ? 432 : 768,
    $DATAMIND_FRAMES: Math.round((parseInt(input.duration) * 24) / 8) * 8 + 1,
    $DATAMIND_FPS: 24,
  };
  for (const node of Object.values(graph))
    for (const [key, v] of Object.entries(node.inputs))
      if (typeof v === 'string' && Object.hasOwn(params, v))
        node.inputs[key] = params[v];
  const queued = await (
    await call('/prompt', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: graph, client_id: randomUUID() }),
    })
  ).json();
  if (typeof queued.prompt_id !== 'string')
    throw new Error('Local video workflow rejected.');
  const id = queued.prompt_id;
  try {
    for (;;) {
      await wait(1000, undefined, { signal });
      const entry = (
        await (await call('/history/' + encodeURIComponent(id))).json()
      )[id];
      if (!entry) continue;
      if (entry.status?.status_str === 'error')
        throw new Error('Local video workflow failed.');
      const files = Object.values(entry.outputs ?? {}).flatMap((n: any) => [
        ...(n.videos || []),
        ...(n.gifs || []),
        ...(n.images || []),
      ]);
      const file = files.find(
        (f) =>
          typeof f.filename === 'string' &&
          /\.mp4$/i.test(f.filename) &&
          f.type === 'output',
      );
      if (!file) throw new Error('Configure the workflow to save an MP4.');
      const res = await call(
        '/view?' +
          new URLSearchParams({
            filename: file.filename,
            subfolder: file.subfolder || '',
            type: 'output',
          }),
      );
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of res.body as any) {
        bytes += chunk.length;
        if (bytes > MAX_VIDEO) throw new Error('Video exceeds output limit.');
        chunks.push(Buffer.from(chunk));
      }
      return {
        bytes: Buffer.concat(chunks),
        provider: 'comfyui',
        mode: 'generative',
        interactionId: id,
      };
    }
  } finally {
    if (signal.aborted)
      void fetch(base + '/queue', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ delete: [id] }),
        signal: AbortSignal.timeout(1000),
        redirect: 'error',
      }).catch(() => {});
  }
}
export async function generateVideo(
  input: VideoInput,
  signal?: AbortSignal,
): Promise<VideoResult> {
  const ready = await getMediaReadiness();
  let safeToSubmitAnotherGenerator = true;
  return runCapability<VideoResult>(
    'video',
    [
      {
        id: 'gemini',
        available: isGeminiConfigured,
        timeoutMs: 305000,
        run: async (s) => {
          // A lost response can mean the cloud accepted the job. In this case only
          // deterministic rendering may take over; do not enqueue another generator.
          safeToSubmitAnotherGenerator = false;
          try {
            const r = await animateImageWithOmniFlash({
              ...input,
              imageBase64: input.image.toString('base64'),
            });
            s.throwIfAborted();
            return {
              bytes: Buffer.from(r.videoBase64, 'base64'),
              provider: 'gemini',
              mode: 'generative',
              interactionId: r.interactionId,
            };
          } catch (error) {
            safeToSubmitAnotherGenerator = [
              400, 401, 403, 404, 413, 422, 429,
            ].includes(Number((error as { status?: number })?.status));
            throw error;
          }
        },
        validate: validateVideo,
      },
      {
        id: 'comfyui',
        available: () => ready.comfyui && safeToSubmitAnotherGenerator,
        timeoutMs: 300000,
        run: (s) => comfy(input, s),
        validate: validateVideo,
      },
      {
        id: 'ffmpeg',
        available: () => ready.ffmpeg,
        timeoutMs: 65000,
        run: (s) => renderCameraMotion(input, s),
        validate: validateVideo,
      },
    ],
    { signal },
  );
}
