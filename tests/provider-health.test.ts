import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../server/providers/localLlmProvider.ts', () => ({
  getLlmReadiness: async () => ({ ready: true, state: 'available', model: 'fixture' }),
}));
vi.mock('../server/providers/documentModels.ts', () => ({
  getNlpReadiness: async () => ({ embedding: false, translation: false }),
}));
vi.mock('../server/providers/mediaReadiness.ts', () => ({
  getMediaReadiness: async () => ({ ffmpeg: true, sherpa: false, whisper: false, comfyui: false }),
}));
import { getAiHealth } from '../server/providers/healthCheck.ts';
afterEach(() => vi.unstubAllEnvs());
it('reports eligible cloud routing truthfully even before the first request', async () => {
  vi.stubEnv('GEMINI_API_KEY', 'test-fixture');
  const health = await getAiHealth();
  expect(health.mode).toBe('Online AI configured');
  expect(health.gemini).toBe('Awaiting request');
});
it('lists local-only capabilities with an empty key', async () => {
  vi.stubEnv('GEMINI_API_KEY', '');
  const health = await getAiHealth();
  expect(health.mode).toBe('Local AI');
  expect(health.capabilities.find((c) => c.id === 'video')?.local).toBe('FFmpeg camera motion');
  expect(health.capabilities.find((c) => c.id === 'streaming')?.local).toBe('Model unavailable');
});
