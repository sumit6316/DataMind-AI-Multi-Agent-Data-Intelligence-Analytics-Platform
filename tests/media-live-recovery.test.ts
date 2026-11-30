import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';

// Simulates only the remote transport. The recovered words come from the real local engine.
const cloud = vi.hoisted(() => ({ send: vi.fn(), close: vi.fn() }));
vi.mock('../server/lib/gemini.ts', () => ({
  GEMINI_LIVE_TRANSCRIBE_MODEL: 'fixture',
  isGeminiConfigured: () => true,
  getLiveGeminiClient: () => ({
    live: {
      connect: async ({
        callbacks,
      }: {
        callbacks: Record<string, (e: unknown) => void>;
      }) => {
        queueMicrotask(() => callbacks.onmessage({ setupComplete: true }));
        cloud.send.mockImplementation((event) => {
          if (event.audioStreamEnd) {
            callbacks.onmessage({
              serverContent: {
                inputTranscription: { text: 'abandoned partial input' },
              },
            });
            queueMicrotask(() => callbacks.onclose({ code: 1011 }));
          }
        });
        return { sendRealtimeInput: cloud.send, close: cloud.close };
      },
    },
  }),
}));
import {
  AudioWindow,
  transcribeWindow,
} from '../server/providers/transcriptionProvider.ts';
import {
  mediaRoot,
  sherpaPython,
  sherpaModel,
} from '../server/providers/mediaReadiness.ts';
const sample = path.join(mediaRoot(), 'whisper-sample.wav');
const provisioned =
  existsSync(sample) &&
  existsSync(sherpaPython()) &&
  existsSync(path.join(sherpaModel(), 'tokens.txt'));
it.skipIf(!provisioned)(
  'replays a cloud-disconnected window into real local Sherpa without committing abandoned cloud text',
  async () => {
    const wave = readFileSync(sample);
    const pcm = wave.subarray(wave.indexOf('data') + 8);
    const w = new AudioWindow(),
      updates: Array<{ provider: string; text: string }> = [];
    for (let i = 0; i < pcm.length; i += 8192) w.add(pcm.subarray(i, i + 8192));
    w.end();
    const result = await transcribeWindow(
      w,
      'mic',
      (text, provider) => updates.push({ provider, text }),
      AbortSignal.timeout(15000),
    );
    expect(updates).toContainEqual({
      provider: 'gemini',
      text: 'abandoned partial input',
    });
    expect(updates).toContainEqual({ provider: 'sherpa', text: '' });
    expect(result.provider).toBe('sherpa');
    expect(result.text.toLowerCase()).toContain('country');
    expect(result.text).not.toContain('abandoned');
    expect(cloud.close).toHaveBeenCalledTimes(1);
  },
  20000,
);
