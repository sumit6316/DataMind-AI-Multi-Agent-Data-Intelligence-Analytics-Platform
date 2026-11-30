import { AsyncLocalStorage } from 'node:async_hooks';

export type Capability =
  | 'text'
  | 'json'
  | 'classification'
  | 'intent'
  | 'cleaning'
  | 'chart'
  | 'sql'
  | 'chat'
  | 'profile'
  | 'documentQA'
  | 'summary'
  | 'translation'
  | 'study'
  | 'explanation'
  | 'embedding'
  | 'transcription'
  | 'streaming'
  | 'video'
  | 'entities'
  | 'keywords'
  | 'sentiment';

export interface ProviderCandidate<T> {
  id: string;
  run(signal: AbortSignal): Promise<T> | T;
  available?(signal: AbortSignal): boolean | Promise<boolean>;
  validate?(value: T): T | Promise<T>;
  timeoutMs?: number;
}

const context = new AsyncLocalStorage<AbortSignal>();
const resultObserver = new AsyncLocalStorage<(id: string, capability: Capability) => void>();
export function observeProviders<T>(
  observe: (id: string, capability: Capability) => void,
  work: () => T,
): T {
  return resultObserver.run(observe, work);
}
export function withProviderSignal<T>(signal: AbortSignal, work: () => T): T {
  const inherited = context.getStore();
  return context.run(inherited ? AbortSignal.any([signal, inherited]) : signal, work);
}
export const currentProviderSignal = () => context.getStore();

export class CapabilityUnavailable extends Error {
  readonly status = 503;
  constructor(
    readonly capability: Capability,
    message = 'This operation needs an available AI model. Check model readiness in Settings and try again.',
  ) {
    super(message);
  }
}

interface Circuit {
  failures: number;
  until: number;
  probing: boolean;
}
const MAX_PARALLEL: Record<string, number> = {
  gemini: 6,
  ollama: 1,
  minilm: 2,
  m2m100: 1,
  comfyui: 1,
  ffmpeg: 2,
  whisper: 1,
  sherpa: 2,
  rules: 16,
};
const claims = new Map<string, number>();
const circuits = new Map<string, Circuit>();
const successful = new Map<Capability, { id: string; at: number }>();
const lastSuccess = new Map<string, number>();

function circuitKey(id: string, cap: Capability) {
  return id + '/' + cap;
}
function markFailure(id: string, cap: Capability, error: unknown) {
  const status = Number((error as { status?: number })?.status);
  const isGlobal =
    id === 'gemini' &&
    ([401, 403, 429].includes(status) ||
      /API_KEY_INVALID|API key not valid|rejected the credentials|project quota|RESOURCE_EXHAUSTED/i.test(
        String(error),
      ));
  const key = isGlobal ? id : circuitKey(id, cap);
  const failures = (circuits.get(key)?.failures ?? 0) + 1;
  const base = isGlobal ? 60_000 : 3_000;
  const delay =
    Math.min(isGlobal ? 600_000 : 60_000, base * 2 ** Math.min(6, failures - 1)) *
    (0.8 + Math.random() * 0.4);
  circuits.set(key, { failures, until: Date.now() + delay, probing: false });
}
export function providerState(id: string, capability?: Capability) {
  const keys = capability ? [id, circuitKey(id, capability)] : [id];
  const blocked = keys.some((k) => {
    const c = circuits.get(k);
    return c && (c.until > Date.now() || c.probing);
  });
  return {
    blocked,
    busy: (claims.get(id) ?? 0) > 0,
    verified:
      !keys.some((k) => circuits.has(k)) &&
      Date.now() - (lastSuccess.get(capability ? circuitKey(id, capability) : id) ?? -Infinity) <
        300_000,
  };
}
export function lastProvider(capability: Capability) {
  return successful.get(capability)?.id;
}

async function untilAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try {
    return await Promise.race([operation, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

// A timed-out operation that ignores cancellation keeps its resource slot until it settles.
export async function runCapability<T>(
  capability: Capability,
  candidates: ProviderCandidate<T>[],
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  const inherited = currentProviderSignal();
  const caller =
    inherited && options.signal
      ? AbortSignal.any([inherited, options.signal])
      : (options.signal ?? inherited);
  let safeFailure: CapabilityUnavailable | undefined;
  for (const candidate of candidates) {
    caller?.throwIfAborted();
    if (candidate.available) {
      const timeout = AbortSignal.timeout(Math.min(4_000, candidate.timeoutMs ?? 4_000));
      const probe = caller ? AbortSignal.any([caller, timeout]) : timeout;
      try {
        if (!(await untilAbort(Promise.resolve(candidate.available(probe)), probe))) continue;
      } catch {
        caller?.throwIfAborted();
        continue;
      }
    }
    const { id } = candidate;
    const keys = [id, circuitKey(id, capability)];
    if (providerState(id, capability).blocked || (claims.get(id) ?? 0) >= (MAX_PARALLEL[id] ?? 2))
      continue;
    caller?.throwIfAborted();
    const probes = keys.map((k) => circuits.get(k)).filter((c): c is Circuit => Boolean(c));
    probes.forEach((c) => {
      c.probing = true;
    });
    claims.set(id, (claims.get(id) ?? 0) + 1);
    const deadline = AbortSignal.timeout(candidate.timeoutMs ?? 30_000);
    const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
    const operation = Promise.resolve()
      .then(() =>
        withProviderSignal(signal, async () => {
          signal.throwIfAborted();
          const result = await candidate.run(signal);
          signal.throwIfAborted();
          return candidate.validate ? await candidate.validate(result) : result;
        }),
      )
      .finally(() => claims.set(id, Math.max(0, (claims.get(id) ?? 1) - 1)));
    try {
      const result = await untilAbort(operation, signal);
      signal.throwIfAborted();
      for (const key of keys) {
        // An older successful request must not close a newer failure's circuit.
        if (probes.includes(circuits.get(key)!)) circuits.delete(key);
      }
      successful.set(capability, { id, at: Date.now() });
      lastSuccess.set(id, Date.now());
      lastSuccess.set(circuitKey(id, capability), Date.now());
      resultObserver.getStore()?.(id, capability);
      return result;
    } catch (error) {
      caller?.throwIfAborted();
      if (error instanceof CapabilityUnavailable) safeFailure = error;
      else if (id !== 'rules') markFailure(id, capability, error);
    } finally {
      probes.forEach((c) => {
        c.probing = false;
      });
    }
  }
  caller?.throwIfAborted();
  throw safeFailure ?? new CapabilityUnavailable(capability);
}
