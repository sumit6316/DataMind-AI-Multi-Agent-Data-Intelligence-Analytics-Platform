import { afterEach, expect, it, vi } from 'vitest';

const cloud = vi.hoisted(() => vi.fn());
vi.mock('../server/lib/gemini.ts', () => ({
  isGeminiConfigured: () => true,
  animateImageWithOmniFlash: cloud,
}));

vi.mock('../server/providers/mediaReadiness.ts', () => ({
  getMediaReadiness: () => Promise.resolve({ comfyui: true, ffmpeg: false }),
  comfyUrl: () => 'http://127.0.0.1:8188',
  readComfyGraph: async () => ({
    '1': { class_type: 'LoadImage', inputs: { image: '$DATAMIND_IMAGE' } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: '$DATAMIND_PROMPT' } },
  }),
}));

const input = {
  image: Buffer.from([255, 216, 255, 224]),
  mimeType: 'image/jpeg',
  prompt: 'a slow turn',
  aspectRatio: '16:9' as const,
  duration: '5s',
};
function box(type: string, payload: Buffer) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(payload.length + 8);
  header.write(type, 4);
  return Buffer.concat([header, payload]);
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  cloud.mockReset();
});

it('does not enqueue a second generative job after an ambiguous cloud submission', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  cloud.mockRejectedValue(new Error('Connection lost after submission'));
  const { generateVideo } = await import(
    '../server/providers/videoProvider.ts'
  );
  await expect(generateVideo(input)).rejects.toThrow();
  expect(cloud).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('submits the input and prompt once after a definitive cloud rejection and reads only that job’s MP4', async () => {
  cloud.mockRejectedValue(
    Object.assign(new Error('Credentials rejected'), { status: 403 }),
  );
  const out = Buffer.concat([
    box('ftyp', Buffer.from('isom')),
    box(
      'moov',
      box(
        'trak',
        box(
          'mdia',
          box('hdlr', Buffer.concat([Buffer.alloc(8), Buffer.from('vide')])),
        ),
      ),
    ),
    box('mdat', Buffer.from([1, 2])),
  ]);
  let uploadName = '';
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, args: RequestInit) => {
    const route = new URL(url).pathname;
    calls.push(route);
    if (route === '/upload/image') {
      uploadName = ((args.body as FormData).get('image') as File).name;
      return Response.json({ name: uploadName });
    }
    if (route === '/prompt') {
      const { prompt } = JSON.parse(String(args.body));
      expect(prompt['1'].inputs.image).toBe(uploadName);
      expect(prompt['2'].inputs.text).toBe(input.prompt);
      return Response.json({ prompt_id: 'job-A' });
    }
    if (route === '/history/job-A')
      return Response.json({
        'job-A': {
          outputs: {
            out: { videos: [{ filename: 'ours.mp4', type: 'output' }] },
          },
        },
      });
    if (route === '/view') {
      expect(new URL(url).searchParams.get('filename')).toBe('ours.mp4');
      return new Response(new Uint8Array(out));
    }
    throw new Error('Unexpected local service route');
  });
  const { generateVideo } = await import(
    '../server/providers/videoProvider.ts'
  );
  const r = await generateVideo(input);
  expect(r.provider).toBe('comfyui');
  expect(r.mode).toBe('generative');
  expect(r.interactionId).toBe('job-A');
  expect(r.bytes).toEqual(out);
  expect(calls).toEqual([
    '/upload/image',
    '/prompt',
    '/history/job-A',
    '/view',
  ]);
});
