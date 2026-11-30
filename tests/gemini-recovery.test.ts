import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GEMINI_FALLBACK_TEXT_MODEL,
  GEMINI_TEXT_MODEL,
  generateText,
} from '../server/lib/gemini.ts';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent: generate };
  },
  Type: {},
}));

describe('Gemini text request recovery', () => {
  beforeEach(() => {
    vi.stubEnv('GEMINI_API_KEY', 'test-only');
    generate.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('uses the fallback after repeated model overload', async () => {
    const busy = Object.assign(new Error('UNAVAILABLE'), { status: 503 });
    generate
      .mockRejectedValueOnce(busy)
      .mockRejectedValueOnce(busy)
      .mockResolvedValueOnce({ text: 'Completed' });
    await expect(generateText('test')).resolves.toBe('Completed');
    expect(generate.mock.calls.map(([request]) => request.model)).toEqual([
      GEMINI_TEXT_MODEL,
      GEMINI_TEXT_MODEL,
      GEMINI_FALLBACK_TEXT_MODEL,
    ]);
  });

  it('shows quota guidance without repeating a quota-limited request', async () => {
    generate.mockRejectedValue(
      Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 }),
    );
    await expect(generateText('test')).rejects.toThrow(/quota/i);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('surfaces server connectivity after both models fail to connect', async () => {
    generate.mockRejectedValue(new TypeError('fetch failed'));
    await expect(generateText('test')).rejects.toThrow(
      /server’s network connection/i,
    );
    expect(generate).toHaveBeenCalledTimes(4);
  });
});
