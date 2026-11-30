import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import {
  cleanDataset,
  parseCsvText,
  profileDataset,
  readDatasetPreview,
  type CleaningOptions,
} from '../agents/cleaningAgent.ts';
import {
  buildChartData,
  type ChartConfig,
} from '../agents/visualizationAgent.ts';
import { registerCsvAsSqlite } from '../agents/sqlAgent.ts';

export type DatasetJob =
  | { op: 'profile'; csv: string }
  | { op: 'profile'; path: string }
  | { op: 'preview'; path: string }
  | { op: 'clean'; path: string; options: CleaningOptions }
  | { op: 'chart'; path: string; config: ChartConfig }
  | { op: 'register'; path: string; connection: string; table: string };
export type JobResults = {
  profile: {
    headers: string[];
    preview: Record<string, string>[];
    profile: ReturnType<typeof profileDataset>;
  };
  preview: ReturnType<typeof readDatasetPreview>;
  clean: ReturnType<typeof cleanDataset>;
  chart: ReturnType<typeof buildChartData>;
  register: Awaited<ReturnType<typeof registerCsvAsSqlite>>;
};
async function compute(job: DatasetJob) {
  switch (job.op) {
    case 'profile': {
      const { headers, rows } = parseCsvText(
        'path' in job ? fs.readFileSync(job.path, 'utf8') : job.csv,
      );
      if ('csv' in job && !rows.length)
        throw new Error('Include at least one data row below the CSV header.');
      return {
        headers,
        preview: rows.slice(0, 50),
        profile: profileDataset(headers, rows),
      };
    }
    case 'preview':
      return readDatasetPreview(job.path, 50);
    case 'clean':
      return cleanDataset(fs.readFileSync(job.path, 'utf8'), job.options);
    case 'chart':
      return buildChartData(job.path, job.config);
    case 'register':
      return registerCsvAsSqlite(job.path, job.connection, job.table);
  }
}
if (parentPort)
  compute(workerData)
    .then((value) => parentPort!.postMessage({ value }))
    .catch((error) =>
      parentPort!.postMessage({
        error: error.message || 'Dataset processing failed.',
      }),
    );
