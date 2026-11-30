import os from 'node:os';
import { readFileSync } from 'node:fs';

const pinned: { model: string; digest: string } = JSON.parse(
  readFileSync(new URL('../../models/llm.json', import.meta.url), 'utf8'),
);
export const DEFAULT_MODEL = pinned.model;
const localNames = new Set(['127.0.0.1', 'localhost', '[::1]']);
export function ollamaConfig() {
  const model = process.env.DATAMIND_OLLAMA_MODEL?.trim() || DEFAULT_MODEL;
  const url = new URL(process.env.DATAMIND_OLLAMA_URL || 'http://127.0.0.1:11434');
  if (
    !localNames.has(url.hostname) ||
    url.protocol !== 'http:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !/^[a-z\d][\w.:/-]{0,100}$/i.test(model) ||
    /cloud/i.test(model)
  ) {
    throw new Error('Configure a loopback Ollama service and a local model.');
  }
  return {
    model,
    base: url.origin,
    digest: process.env.DATAMIND_OLLAMA_DIGEST?.trim() || (model === DEFAULT_MODEL ? pinned.digest : ''),
  };
}
export interface LlmReadiness {
  ready: boolean;
  model: string;
  compute?: 'GPU' | 'CPU';
  state: 'available' | 'missing' | 'offline' | 'limited memory' | 'disabled' | 'digest mismatch';
}
let cached: { key: string; until: number; pending: Promise<LlmReadiness> } | undefined;

export async function getLlmReadiness(): Promise<LlmReadiness> {
  let config: ReturnType<typeof ollamaConfig>;
  try {
    config = ollamaConfig();
  } catch {
    return { ready: false, model: '', state: 'disabled' };
  }
  const { base, model, digest } = config;
  if (process.env.DATAMIND_OLLAMA_DISABLED === '1') return { ready: false, model, state: 'disabled' };
  if (os.totalmem() < 3 * 1024 ** 3) return { ready: false, model, state: 'limited memory' };
  const key = JSON.stringify(config);
  if (cached?.key === key && cached.until > Date.now()) return cached.pending;
  const pending = (async (): Promise<LlmReadiness> => {
    try {
      const opts = { signal: AbortSignal.timeout(1500), redirect: 'error' as const };
      const resp = await fetch(base + '/api/tags', opts);
      if (!resp.ok) throw new Error();
      const { models } = await resp.json();
      const entry = Array.isArray(models) && models.find((m) => m.name === model || m.model === model);
      if (!entry || !entry.size || typeof entry.digest !== 'string')
        return { ready: false, model, state: 'missing' };
      if (entry.size > os.totalmem() * 0.8) return { ready: false, model, state: 'limited memory' };
      if (digest && entry.digest.replace(/^sha256:/, '') !== digest)
        return { ready: false, model, state: 'digest mismatch' };
      const detail = await fetch(base + '/api/show', {
        ...opts,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      });
      if (!detail.ok) throw new Error();
      const info = await detail.json();
      if (info.remote_model || info.remote_host || !info.details?.quantization_level)
        return { ready: false, model, state: 'missing' };
      let compute: LlmReadiness['compute'];
      try {
        const running = await fetch(base + '/api/ps', opts);
        const active =
          running.ok && (await running.json()).models?.find((m: { name: string }) => m.name === model);
        if (active && typeof active.size_vram === 'number')
          compute = active.size_vram > 0 ? 'GPU' : 'CPU';
      } catch {
        /* Engine placement becomes known after a model has loaded. */
      }
      return { ready: true, model, state: 'available', compute };
    } catch {
      return { ready: false, model, state: 'offline' };
    }
  })();
  cached = { key, until: Date.now() + 10_000, pending };
  return pending;
}

function ollamaSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type' && typeof value === 'string') result.type = value.toLowerCase();
    else if (key === 'properties' && value && typeof value === 'object')
      result.properties = Object.fromEntries(
        Object.entries(value).map(([name, property]) => [name, ollamaSchema(property)]),
      );
    else if (key === 'items' && value && typeof value === 'object')
      result.items = ollamaSchema(value as Record<string, unknown>);
    else if (
      [
        'enum',
        'required',
        'description',
        'minimum',
        'maximum',
        'minItems',
        'maxItems',
        'additionalProperties',
      ].includes(key)
    )
      result[key] = value;
  }
  return result;
}
export async function localGenerate(
  prompt: string,
  system: string | undefined,
  signal: AbortSignal,
  schema?: Record<string, unknown>,
) {
  const { model, base } = ollamaConfig();
  // Reject oversized evidence rather than silently cutting off a schema or the user's question.
  if (prompt.length + (system?.length ?? 0) > 14_000)
    throw new Error('Input exceeds the local model context budget.');
  const response = await fetch(base + '/api/chat', {
    method: 'POST',
    signal,
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        { role: 'user', content: prompt },
      ],
      stream: false,
      ...(model.startsWith('qwen3:') ? { think: false } : {}),
      keep_alive: '3m',
      format: schema ? ollamaSchema(schema) : undefined,
      options: { temperature: 0, num_ctx: 4096, num_predict: 768 },
    }),
  });
  if (!response.ok)
    throw Object.assign(new Error('Local inference unavailable.'), { status: response.status });
  const data = await response.json();
  if (!data.done || data.done_reason === 'length' || typeof data.message?.content !== 'string')
    throw new Error('Incomplete local inference.');
  const result = data.message.content.trim();
  if (!result || result.length > 32_000) throw new Error('Invalid local output.');
  return result;
}
