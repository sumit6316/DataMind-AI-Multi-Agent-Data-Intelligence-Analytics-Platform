import { generateJson, generateText, isGeminiConfigured, Type } from '../lib/gemini.ts';
import { getLlmReadiness, localGenerate } from './localLlmProvider.ts';
import { runCapability, type Capability, type ProviderCandidate } from './providerGateway.ts';
export { Type };

interface Request<T> {
  capability: Capability;
  prompt: string;
  system?: string;
  validate?: (value: T) => T | Promise<T>;
  local?: (signal: AbortSignal) => T | Promise<T>;
  localId?: string;
  localFirst?: boolean;
  localAvailable?: () => boolean | Promise<boolean>;
  localTimeoutMs?: number;
  signal?: AbortSignal;
}
async function generate<T>(
  request: Request<T>,
  cloud: () => Promise<T>,
  localLlm: (s: AbortSignal) => Promise<T>,
) {
  const candidates: ProviderCandidate<T>[] = [
    {
      id: 'gemini',
      available: isGeminiConfigured,
      timeoutMs: 12_000,
      run: cloud,
      validate: request.validate,
    },
    {
      id: 'ollama',
      available: async () => (await getLlmReadiness()).ready,
      timeoutMs: 45_000,
      run: localLlm,
      validate: request.validate,
    },
  ];
  if (request.local)
    candidates.splice(request.localFirst ? 1 : candidates.length, 0, {
      id: request.localId ?? 'rules',
      run: request.local,
      available: request.localAvailable,
      timeoutMs: request.localTimeoutMs,
      validate: request.validate,
    });
  return runCapability(request.capability, candidates, { signal: request.signal });
}
export function aiText(request: Request<string>) {
  const validate = async (value: string) => {
    if (typeof value !== 'string' || !value.trim()) throw new Error('Empty text response.');
    return request.validate ? await request.validate(value.trim()) : value.trim();
  };
  return generate(
    { ...request, validate },
    () => generateText(request.prompt, request.system),
    (s) => localGenerate(request.prompt, request.system, s),
  );
}
export function aiJson<T>(
  request: Omit<Request<T>, 'validate'> & {
    schema: Record<string, unknown>;
    validate: (raw: unknown) => T | Promise<T>;
  },
) {
  return generate<T>(
    request,
    () => generateJson<T>(request.prompt, request.schema, request.system),
    async (s) => JSON.parse(await localGenerate(request.prompt, request.system, s, request.schema)) as T,
  );
}
