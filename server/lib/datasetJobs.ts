import { Worker } from 'node:worker_threads';
import type { DatasetJob, JobResults } from './datasetWorker.ts';

let running = 0;
const waiting: Array<() => void> = [];
export async function runDatasetJob<T extends DatasetJob>(
  job: T,
): Promise<JobResults[T['op']]> {
  if (running >= 2) {
    if (waiting.length >= 12)
      throw new Error('Other datasets are processing. Try again shortly.');
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else running++;
  try {
    return await new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL('./datasetWorker.mjs', import.meta.url),
        {
          workerData: job,
          execArgv: [],
          resourceLimits: { maxOldGenerationSizeMb: 384 },
        },
      );
      const timer = setTimeout(() => {
        reject(
          new Error(
            'Processing timed out. Try a smaller file or fewer columns.',
          ),
        );
        void worker.terminate();
      }, 90_000);
      worker.once('message', (res) => {
        clearTimeout(timer);
        if (res.error) reject(new Error(res.error));
        else resolve(res.value);
      });
      worker.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      worker.once('exit', () => {
        clearTimeout(timer);
        reject(
          new Error(
            'The dataset worker stopped before completing the operation.',
          ),
        );
      });
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
