import { CapabilityUnavailable } from './providerGateway.ts';
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const runtimeDir = fileURLToPath(new URL('../../models/nlp/', import.meta.url));
type Model = { model: string; revision: string; files: Record<string, { bytes: number }> };
export const documentModels: Record<'embedding' | 'translation', Model> = JSON.parse(
  fs.readFileSync(path.join(runtimeDir, 'manifest.json'), 'utf8'),
);

export function modelProvisioned(capability: keyof typeof documentModels) {
  const minimumMemory = capability === 'translation' ? 3 * 2 ** 30 : 512 * 2 ** 20;
  if (os.totalmem() < minimumMemory) return false;
  const m = documentModels[capability];
  const base = path.resolve(
    process.env.DATAMIND_NLP_MODELS || path.join(runtimeDir, 'weights'),
    m.model,
    m.revision,
  );
  try {
    return (
      fs.existsSync(
        path.join(runtimeDir, 'node_modules', '@huggingface', 'transformers', 'package.json'),
      ) &&
      Object.entries(m.files).every(
        ([file, spec]) => fs.statSync(path.join(base, file)).size === spec.bytes,
      )
    );
  } catch {
    return false;
  }
}
export async function getNlpReadiness() {
  return { embedding: modelProvisioned('embedding'), translation: modelProvisioned('translation') };
}

type EmbeddingJob = { capability: 'embedding'; texts: string[] };
type TranslationJob = { capability: 'translation'; text: string; source: string; target: string };
type SummaryJob = { capability: 'extractive-summary'; text: string };
type StudyJob = { capability: 'extractive-study'; text: string };
type Job = EmbeddingJob | TranslationJob | SummaryJob | StudyJob;
type Ticket = {
  job: Job;
  signal: AbortSignal;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onAbort: () => void;
};
let worker: ChildProcess | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let active: Ticket | undefined;
let sequence = 0;
const queue: Ticket[] = [];

function complete(item: Ticket, value?: unknown, error?: Error) {
  item.signal.removeEventListener('abort', item.onAbort);
  if (active === item) active = undefined;
  if (error) item.reject(error);
  else item.resolve(value);
}

function closeWorker() {
  const child = worker;
  worker = undefined;
  child?.kill('SIGKILL');
}

function dispatch() {
  clearTimeout(idle);
  if (active) return;
  const item = queue.shift();
  if (!item) {
    worker?.unref();
    worker?.channel?.unref();
    idle = setTimeout(closeWorker, 60_000);
    idle.unref();
    return;
  }
  active = item;
  try {
    if (!worker) {
      const child = fork(path.join(runtimeDir, 'infer.mjs'), [], {
        execArgv: [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: {
          PATH: process.env.PATH,
          DATAMIND_NLP_MODELS: process.env.DATAMIND_NLP_MODELS,
          NODE_ENV: 'production',
        },
      });
      worker = child;
      const failed = () => {
        if (child !== worker) return;
        closeWorker();
        if (active)
          complete(
            active,
            undefined,
            new Error('Local document inference stopped. Check model integrity and available memory.'),
          );
        dispatch();
      };
      child.on('error', failed);
      child.on('exit', failed);
      child.on('message', (message: { id: number; value?: unknown; error?: string; code?: string }) => {
        if (worker !== child || !active || message.id !== sequence) return;
        const error =
          message.code === 'source-language'
            ? new CapabilityUnavailable(
                'translation',
                'Choose the source language for this passage and try again.',
              )
            : message.error
              ? new Error(message.error)
              : undefined;
        complete(active, message.value, error);
        dispatch();
      });
    }
    worker.ref();
    worker.channel?.ref();
    worker.send({ id: ++sequence, job: item.job });
  } catch {
    closeWorker();
    complete(item, undefined, new Error('Unable to start local document inference.'));
    dispatch();
  }
}

export function runDocumentModel(job: EmbeddingJob, signal: AbortSignal): Promise<number[][]>;
export function runDocumentModel(job: TranslationJob, signal: AbortSignal): Promise<string>;
export function runDocumentModel(job: SummaryJob, signal: AbortSignal): Promise<string>;
export function runDocumentModel(
  job: StudyJob,
  signal: AbortSignal,
): Promise<{ question: string; suggestedAnswer: string }[]>;
export function runDocumentModel(job: Job, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  if (queue.length >= 8) return Promise.reject(new Error('Local document inference is busy.'));
  return new Promise((resolve, reject) => {
    const item: Ticket = {
      job,
      signal,
      resolve,
      reject,
      onAbort() {
        if (active === item) closeWorker();
        else {
          const idx = queue.indexOf(item);
          if (idx >= 0) queue.splice(idx, 1);
        }
        complete(item, undefined, new DOMException('Document inference cancelled.', 'AbortError'));
        dispatch();
      },
    };
    signal.addEventListener('abort', item.onAbort, { once: true });
    queue.push(item);
    dispatch();
  });
}
