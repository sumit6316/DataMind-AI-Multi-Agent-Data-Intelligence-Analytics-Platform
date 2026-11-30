import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import type { Capability } from '../server/providers/providerGateway.ts';
const sdk = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  Type: { OBJECT: 'OBJECT' },
  GoogleGenAI: class {
    models = { generateContent: sdk };
  },
}));
beforeEach(() => {
  vi.resetModules();
  sdk.mockReset();
  vi.stubEnv('DATAMIND_OLLAMA_DISABLED', '1');
  vi.stubEnv('GEMINI_API_KEY', 'synthetic-test-key');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const args = {
  capability: 'chat' as Capability,
  prompt: 'synthetic fixture',
  schema: { type: 'OBJECT' },
  validate: (raw: unknown) => {
    const value = (raw as { answer?: number })?.answer;
    if (typeof value !== 'number') throw Error('Invalid number.');
    return { answer: value };
  },
  local: () => ({ answer: 2 + 3 }),
};
describe('Language provider integration', () => {
  it('returns valid Gemini output before local inference', async () => {
    sdk.mockResolvedValueOnce({ text: '{"answer":13}' });
    const { aiJson } = await import('../server/providers/language.ts');
    await expect(aiJson(args)).resolves.toEqual({ answer: 13 });
    expect(sdk).toHaveBeenCalledOnce();
  });
  it.each(['', 'not json', '{}', '{"answer":"five"}'])(
    'revalidates malformed structured responses (%s)',
    async (text) => {
      sdk.mockResolvedValueOnce({ text });
      const { aiJson } = await import('../server/providers/language.ts');
      await expect(aiJson(args)).resolves.toEqual({ answer: 5 });
    },
  );
  it('skips an unconfigured primary', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    const { aiJson } = await import('../server/providers/language.ts');
    await expect(aiJson(args)).resolves.toEqual({ answer: 5 });
    expect(sdk).not.toHaveBeenCalled();
  });
  it.each([401, 403, 429])('shares credential/quota cooldown across features (%s)', async (status) => {
    sdk.mockRejectedValue(Object.assign(Error('fixture'), { status }));
    const { aiJson } = await import('../server/providers/language.ts');
    await aiJson(args);
    await aiJson({ ...args, capability: 'sql' });
    expect(sdk).toHaveBeenCalledOnce();
  });
});
describe('Resource and failure isolation', () => {
  it.each([500, 503, 'fetch failed', 'out of memory'])(
    'routes around %s and keeps other capabilities usable',
    async (reason) => {
      const { runCapability } = await import('../server/providers/providerGateway.ts');
      const fail = vi.fn(() => {
        throw Object.assign(Error(String(reason)), { status: reason });
      });
      const candidates = [
        { id: 'local-engine', run: fail },
        { id: 'rules', run: () => 7 },
      ];
      expect(await runCapability('sql', candidates)).toBe(7);
      await runCapability('sql', candidates);
      await runCapability('summary', candidates);
      expect(fail).toHaveBeenCalledTimes(2);
    },
  );
  it('allows one recovery probe per circuit and returns to primary', async () => {
    const { runCapability } = await import('../server/providers/providerGateway.ts');
    vi.useFakeTimers();
    const fail = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue('recovered');
    const candidates = [
      { id: 'engine', run: fail },
      { id: 'rules', run: () => 'offline' },
    ];
    await runCapability('chat', candidates);
    vi.advanceTimersByTime(10_000);
    const results = await Promise.all([
      runCapability('chat', candidates),
      runCapability('chat', candidates),
    ]);
    expect(results.sort()).toEqual(['offline', 'recovered']);
    expect(await runCapability('chat', candidates)).toBe('recovered');
  });
  it('keeps a timed-out engine slot until the underlying task releases it', async () => {
    const { runCapability } = await import('../server/providers/providerGateway.ts');
    let finish!: () => void;
    const run = vi.fn(
      () =>
        new Promise<void>((r) => {
          finish = r;
        }),
    );
    const fallback = vi.fn();
    await runCapability('chat', [
      { id: 'ollama', timeoutMs: 20, run },
      { id: 'rules', run: fallback },
    ]);
    await runCapability('sql', [
      { id: 'ollama', timeoutMs: 20, run },
      { id: 'rules', run: fallback },
    ]);
    expect(run).toHaveBeenCalledOnce();
    expect(fallback).toHaveBeenCalledTimes(2);
    finish();
  });
  it('aborts the active provider without dispatching another or poisoning its circuit', async () => {
    const { runCapability, withProviderSignal, providerState } = await import(
      '../server/providers/providerGateway.ts'
    );
    const controller = new AbortController();
    const fallback = vi.fn();
    const active = withProviderSignal(controller.signal, () =>
      runCapability('chat', [
        {
          id: 'engine',
          run: (s) =>
            new Promise((_, reject) => {
              s.addEventListener('abort', () => reject(s.reason));
              controller.abort();
            }),
        },
        { id: 'rules', run: fallback },
      ]),
    );
    await expect(active).rejects.toMatchObject({ name: 'AbortError' });
    expect(fallback).not.toHaveBeenCalled();
    expect(providerState('engine', 'chat').blocked).toBe(false);
  });
  it('returns a public error when everything fails and omits provider payloads', async () => {
    const { runCapability } = await import('../server/providers/providerGateway.ts');
    await expect(
      runCapability('translation', [
        {
          id: 'engine',
          run() {
            throw Error('private fixture');
          },
        },
      ]),
    ).rejects.toMatchObject({ status: 503, message: expect.not.stringContaining('private fixture') });
  });
});

it('honors cancellation during a stalled readiness probe', async () => {
  const { runCapability } = await import('../server/providers/providerGateway.ts');
  const controller = new AbortController();
  const run = vi.fn(),
    fallback = vi.fn();
  const pending = runCapability(
    'chat',
    [
      { id: 'engine', available: () => new Promise<boolean>(() => {}), run },
      { id: 'rules', run: fallback },
    ],
    { signal: controller.signal },
  );
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(run).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});
