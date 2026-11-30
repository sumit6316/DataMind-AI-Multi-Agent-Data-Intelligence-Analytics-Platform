import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { probeComfy } from '../server/providers/mediaReadiness.ts';
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'datamind-graph-'));
  const file = path.join(dir, 'workflow.json');
  await writeFile(
    file,
    JSON.stringify({
      '1': { class_type: 'Image', inputs: { image: '$DATAMIND_IMAGE' } },
      '2': { class_type: 'Text', inputs: { text: '$DATAMIND_PROMPT' } },
      '3': {
        class_type: 'Loader',
        inputs: { unet_name: 'wan2.1_i2v_480p_14B_fp16.safetensors' },
      },
    }),
  );
  vi.stubEnv('COMFYUI_URL', 'http://127.0.0.1:8188');
  vi.stubEnv('COMFYUI_WORKFLOW', file);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});
it.each([
  ['cpu', 32, 64, true, false],
  ['mps', 16, 16, true, false],
  ['cuda', 24, 32, false, false],
  ['cuda', 24, 32, true, true],
])(
  'checks %s with %d GiB VRAM, %d GiB system RAM and model installed=%s',
  async (type, vram, ram, installed, expected) => {
    const gib = 1024 ** 3;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/system_stats'))
        return Response.json({
          devices: [{ type, vram_total: Number(vram) * gib }],
          system: { ram_total: Number(ram) * gib },
        });
      if (url.endsWith('/object_info'))
        return Response.json({
          Image: { input: {} },
          Text: { input: {} },
          Loader: {
            input: {
              required: {
                unet_name: [
                  'COMBO',
                  {
                    options: installed
                      ? ['wan2.1_i2v_480p_14B_fp16.safetensors']
                      : [],
                  },
                ],
              },
            },
          },
        });
      throw Error('Unexpected readiness probe');
    });
    expect(await probeComfy()).toBe(expected);
  },
);
