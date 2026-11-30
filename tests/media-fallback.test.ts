import { afterEach, expect, it, vi } from 'vitest';
import type { AudioWindow as WindowType } from '../server/providers/transcriptionProvider';
import { runCapability } from '../server/providers/providerGateway';
import { imageCodec, validateVideo } from '../server/providers/videoProvider';
import { AudioWindow } from '../server/providers/transcriptionProvider';

afterEach(() => vi.restoreAllMocks());
it('replays the unfinished speech window in order on a mid-stream failure, without re-emitting earlier finalized IDs', async () => {
  const committed = new Map([[1, 'first completed sentence']]);
  const active: WindowType = new AudioWindow();
  active.add(Buffer.from([0, 24, 0, 0]));
  const partials: string[] = [];
  const result = runCapability('streaming', [
    {
      id: 'test-interrupted-speech',
      run: () =>
        new Promise<string>((_, reject) => {
          let detach = () => {};
          detach = active.listen({
            audio(chunk) {
              partials.push(chunk.toString('hex'));
              if (partials.length === 2) {
                detach();
                reject(new Error('connection closed'));
              }
            },
            end() {},
          });
        }),
    },
    {
      id: 'test-recover-speech',
      run: () =>
        new Promise<string>((resolve) => {
          const replayed: string[] = [];
          active.listen({
            audio: (b) => replayed.push(b.toString('hex')),
            end: () => resolve(replayed.join(',')),
          });
        }),
    },
  ]);
  await vi.waitFor(() => expect(partials).toHaveLength(1));
  active.add(Buffer.from([1, 0, 2, 0]));
  active.end();
  committed.set(2, await result);
  expect([...committed]).toEqual([
    [1, 'first completed sentence'],
    [2, '00180000,01000200'],
  ]);
});
it('rejects unsupported input and malformed video responses', () => {
  expect(() => imageCodec(Buffer.from('<svg></svg>'), 'image/png')).toThrow();
  expect(() =>
    validateVideo({
      bytes: Buffer.from('invalid'),
      provider: 'gemini',
      mode: 'generative',
      interactionId: 'sample',
    }),
  ).toThrow();
});
