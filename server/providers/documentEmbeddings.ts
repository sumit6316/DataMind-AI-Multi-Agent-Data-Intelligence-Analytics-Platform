import { GEMINI_EMBED_MODEL, getGeminiClient, isGeminiConfigured } from '../lib/gemini.ts';
import { currentProviderSignal, runCapability, type ProviderCandidate } from './providerGateway.ts';
import { documentModels, modelProvisioned, runDocumentModel } from './documentModels.ts';

export interface VectorSpace {
  provider: 'gemini' | 'minilm';
  model: string;
  revision: string;
  dimensions: number;
}
export interface IndexedVector {
  space: VectorSpace;
  values: number[];
}
interface Batch {
  space: VectorSpace;
  vectors: number[][];
}

export const localSpace: VectorSpace = {
  provider: 'minilm',
  model: documentModels.embedding.model,
  revision: documentModels.embedding.revision + ':q8-mean-l2-v1',
  dimensions: 384,
};
export function sameSpace(a: VectorSpace, b: VectorSpace) {
  return (
    a.provider === b.provider &&
    a.model === b.model &&
    a.revision === b.revision &&
    a.dimensions === b.dimensions
  );
}
export function validVector(vector: unknown, dimensions: number): vector is number[] {
  return (
    Number.isInteger(dimensions) &&
    dimensions > 0 &&
    dimensions <= 4096 &&
    Array.isArray(vector) &&
    vector.length === dimensions &&
    vector.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    vector.some((v) => v !== 0)
  );
}
export function usableIndex(value: IndexedVector) {
  return (
    value?.space &&
    Boolean(value.space.revision) &&
    validVector(value.values, value.space.dimensions) &&
    (sameSpace(value.space, localSpace) ||
      (value.space.provider === 'gemini' && value.space.model === GEMINI_EMBED_MODEL))
  );
}
export function embeddingCandidates(
  texts: string[],
  allowed?: VectorSpace[],
  localOnly = false,
): ProviderCandidate<Batch>[] {
  const validate = (batch: Batch) => {
    if (allowed && !allowed.some((space) => sameSpace(space, batch.space)))
      throw Error('Embedding space changed.');
    if (
      batch.vectors.length !== texts.length ||
      !batch.vectors.every((vector) => validVector(vector, batch.space.dimensions))
    )
      throw Error('Invalid embedding batch.');
    return batch;
  };
  const candidates: ProviderCandidate<Batch>[] = [];
  if (
    !localOnly &&
    (!allowed || allowed.some((s) => s.provider === 'gemini' && s.model === GEMINI_EMBED_MODEL))
  ) {
    candidates.push({
      id: 'gemini',
      available: isGeminiConfigured,
      timeoutMs: 25_000,
      validate,
      async run(signal) {
        const ai = getGeminiClient();
        const info = await ai.models.get({ model: GEMINI_EMBED_MODEL, config: { abortSignal: signal } });
        if (!info.version?.trim()) throw Error('Gemini did not identify the embedding model revision.');
        const space: VectorSpace = {
          provider: 'gemini',
          model: GEMINI_EMBED_MODEL,
          revision: info.version,
          dimensions: 384,
        };
        if (allowed && !allowed.some((s) => sameSpace(s, space)))
          throw Error('Indexed Gemini model revision unavailable.');
        const vectors: number[][] = [];
        for (let i = 0; i < texts.length; i += 16) {
          signal.throwIfAborted();
          const result = await ai.models.embedContent({
            model: GEMINI_EMBED_MODEL,
            contents: texts.slice(i, i + 16).map((text) => ({ parts: [{ text }] })),
            config: { abortSignal: signal, outputDimensionality: space.dimensions },
          });
          vectors.push(...(result.embeddings ?? []).map((v) => v.values ?? []));
        }
        return { space, vectors };
      },
    });
  }
  if (!allowed || allowed.some((s) => sameSpace(s, localSpace))) {
    candidates.push({
      id: 'minilm',
      available: () => modelProvisioned('embedding'),
      timeoutMs: 60_000,
      validate,
      async run(signal) {
        return {
          space: localSpace,
          vectors: await runDocumentModel({ capability: 'embedding', texts }, signal),
        };
      },
    });
  }
  return candidates;
}
export async function tryEmbeddings(texts: string[], allowed?: VectorSpace[], localOnly = false) {
  if (!texts.length) return null;
  try {
    return await runCapability('embedding', embeddingCandidates(texts, allowed, localOnly));
  } catch (error) {
    currentProviderSignal()?.throwIfAborted();
    if (error instanceof Error && error.name === 'AbortError') throw error;
    // Indexing and scoring remain independently available through lexical retrieval.
    return null;
  }
}
