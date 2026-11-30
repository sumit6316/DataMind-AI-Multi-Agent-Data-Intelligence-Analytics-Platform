import { access, readFile, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const mediaRoot = () =>
  path.resolve(process.env.DATAMIND_MEDIA_DIR || 'data/models/media');
export const whisperBin = () =>
  process.env.WHISPER_BIN || path.join(mediaRoot(), 'bin', 'whisper-cli');
export const whisperModel = () =>
  process.env.WHISPER_MODEL || path.join(mediaRoot(), 'ggml-tiny.en.bin');
export const sherpaPython = () =>
  process.env.SHERPA_PYTHON || path.join(mediaRoot(), 'venv', 'bin', 'python');
export const sherpaModel = () =>
  process.env.SHERPA_MODEL_DIR || path.join(mediaRoot(), 'sherpa');
export const ffmpegBin = () => process.env.FFMPEG_BIN || 'ffmpeg';
export function comfyUrl() {
  if (!process.env.COMFYUI_URL || !process.env.COMFYUI_WORKFLOW)
    return undefined;
  const url = new URL(process.env.COMFYUI_URL);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return undefined;
  return url.origin;
}
export type ComfyGraph = Record<
  string,
  { class_type: string; inputs: Record<string, unknown> }
>;
export async function readComfyGraph(): Promise<ComfyGraph> {
  const filename = process.env.COMFYUI_WORKFLOW!;
  if ((await stat(filename)).size > 2 * 1024 * 1024)
    throw new Error('Video workflow is too large.');
  const graph = JSON.parse(await readFile(filename, 'utf8')) as ComfyGraph;
  const nodes =
    graph && typeof graph === 'object' && !Array.isArray(graph)
      ? Object.values(graph)
      : [];
  if (
    !nodes.length ||
    nodes.some(
      (node) =>
        typeof node?.class_type !== 'string' ||
        !node.inputs ||
        typeof node.inputs !== 'object' ||
        Array.isArray(node.inputs),
    )
  ) {
    throw new Error('Configure a local image-to-video API workflow.');
  }
  const values = nodes.flatMap((node) => Object.values(node.inputs));
  if (
    !values.includes('$DATAMIND_IMAGE') ||
    !values.includes('$DATAMIND_PROMPT')
  ) {
    throw new Error('Configure image and positive prompt inputs.');
  }
  return graph;
}
export async function probeComfy() {
  const base = comfyUrl();
  if (!base) return false;
  const signal = AbortSignal.timeout(1800);
  async function read(route: string) {
    const response = await fetch(base + route, { signal, redirect: 'error' });
    if (!response.ok) throw new Error('Local video renderer unavailable.');
    return response.json();
  }
  const [graph, available, stats] = await Promise.all([
    readComfyGraph(),
    read('/object_info'),
    read('/system_stats'),
  ]);
  const accelerator =
    Array.isArray(stats.devices) &&
    stats.devices.find(
      (device: { type?: string; vram_total?: number }) =>
        ['cuda', 'hip', 'mps', 'xpu', 'npu', 'privateuseone'].includes(
          device?.type ?? '',
        ) && Number(device.vram_total) > 0,
    );
  if (!accelerator) return false;
  const nodes = Object.values(graph);
  // This particular dense 14B fp16 checkpoint cannot even fit its weights in 16 GiB unified RAM.
  const isWan14b = nodes.some(
    (node) => node.inputs.unet_name === 'wan2.1_i2v_480p_14B_fp16.safetensors',
  );
  if (isWan14b) {
    const ram = Number(stats.system?.ram_total) || 0,
      vram = Number(accelerator.vram_total);
    const accessible =
      accelerator.type === 'mps' ? Math.max(ram, vram) : ram + vram;
    if (accessible < 28_000_000_000) return false;
  }
  return nodes.every((node) => {
    const spec = available[node.class_type];
    if (!spec || spec.api_node || spec.api) return false;
    return Object.entries(node.inputs).every(([key, value]) => {
      const input = spec.input?.required?.[key] ?? spec.input?.optional?.[key];
      const choices = Array.isArray(input?.[0])
        ? input[0]
        : input?.[1]?.options;
      return (
        !Array.isArray(choices) ||
        typeof value !== 'string' ||
        value.startsWith('$DATAMIND_') ||
        choices.includes(value)
      );
    });
  });
}
export interface MediaReadiness {
  whisper: boolean;
  sherpa: boolean;
  comfyui: boolean;
  ffmpeg: boolean;
}
let cached: { until: number; state: Promise<MediaReadiness> } | undefined;
export function getMediaReadiness(): Promise<MediaReadiness> {
  if (cached && cached.until > Date.now()) return cached.state;
  const check = async (f: () => Promise<unknown>) => {
    try {
      return (await f()) !== false;
    } catch {
      return false;
    }
  };
  const state = Promise.all([
    check(async () => {
      await access(whisperBin(), constants.X_OK);
      return (await stat(whisperModel())).size > 1024 * 1024;
    }),
    check(async () => {
      await Promise.all(
        [
          'tokens.txt',
          'encoder-epoch-99-avg-1.int8.onnx',
          'decoder-epoch-99-avg-1.int8.onnx',
          'joiner-epoch-99-avg-1.int8.onnx',
        ].map((f) => access(path.join(sherpaModel(), f))),
      );
      await exec(sherpaPython(), ['-c', 'import numpy,sherpa_onnx'], {
        timeout: 4000,
      });
    }),
    check(probeComfy),
    check(async () => {
      const out = await exec(ffmpegBin(), ['-hide_banner', '-encoders'], {
        timeout: 3000,
      });
      return /\blibx264\b/.test(out.stdout);
    }),
  ]).then(([whisper, sherpa, comfyui, ffmpeg]) => ({
    whisper,
    sherpa,
    comfyui,
    ffmpeg,
  }));
  cached = { until: Date.now() + 30000, state };
  return state;
}
