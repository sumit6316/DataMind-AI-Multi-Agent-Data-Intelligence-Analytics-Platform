import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { profileDataset } from '../server/agents/cleaningAgent';

const profileWorker = vi.hoisted(() => vi.fn());
vi.mock('../server/lib/datasetJobs.ts', () => ({ runDatasetJob: profileWorker }));
let store: typeof import('../server/db/store');
let service: typeof import('../server/lib/datasetProfiles');
let temp: string;
const current = profileDataset(['n'], [{ n: '1' }, { n: '2' }]);
const old = JSON.stringify({ ...current, profileRevision: 1, totalMissingCells: 99 });

beforeAll(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'datamind-migration-'));
  vi.stubEnv('DATAMIND_DATA_DIR', temp);
  vi.stubEnv('MONGODB_URI', '');
  store = await import('../server/db/store');
  service = await import('../server/lib/datasetProfiles');
  await store.initStore();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fs.rm(temp, { recursive: true, force: true });
});
async function beginMigration(id: string) {
  const file = path.join(store.UPLOAD_DIR, id + '_fixture.csv');
  await fs.writeFile(file, 'n\n1\n2');
  store.executeSql(
    `INSERT INTO datasets (id,user_id,name,original_filename,storage_path,row_count,col_count,columns_json,profile_json,created_at,updated_at)
    VALUES (?, 'fixture','fixture','fixture.csv',?,2,1,'["n"]',?,'before','before')`,
    [id, file, old],
  );
  let release!: () => void, started!: () => void;
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  profileWorker
    .mockReset()
    .mockResolvedValue({ profile: current })
    .mockImplementationOnce(async () => {
      started();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { profile: current };
    });
  const done = service.datasetWithProfile('fixture', id);
  await waiting;
  return { done, release };
}

test('retains a concurrent cleaning report and deduplicates overlapping requests', async () => {
  const id = 'ds_clean';
  const { done, release } = await beginMigration(id);
  const second = service.datasetWithProfile('fixture', id);
  const cleanedPath = path.join(store.UPLOAD_DIR, id + '_cleaned.csv');
  await fs.writeFile(cleanedPath, 'n\n1');
  const report = {
    beforeProfile: current,
    afterProfile: profileDataset(['n'], [{ n: '1' }]),
    operationsApplied: [{ operation: 'test marker', affectedCount: 1 }],
  };
  store.executeSql(
    'UPDATE datasets SET cleaned_storage_path=?,quality_report_json=?,updated_at=? WHERE id=?',
    [cleanedPath, JSON.stringify(report), 'after', id],
  );
  release();
  const [a, b] = await Promise.all([done, second]);
  expect(a?.quality_report_json).toBe(b?.quality_report_json);
  expect(JSON.parse(a!.quality_report_json!)).toEqual(report);
  expect(JSON.parse(a!.profile_json).profileRevision).toBe(2);
  expect(profileWorker).toHaveBeenCalledTimes(2); // first snapshot, then retry against the concurrent edit
});

test('a deletion during profiling stays deleted', async () => {
  const id = 'ds_removed';
  const { done, release } = await beginMigration(id);
  store.executeSql('DELETE FROM datasets WHERE id=?', [id]);
  release();
  expect(await done).toBeNull();
});

test('only the local CSV owned by the record is available after relocation', async () => {
  const id = 'ds_relocated';
  const originalName = id + '_fixture.csv';
  const outside = path.join(temp, originalName);
  const local = path.join(store.UPLOAD_DIR, originalName);
  const row = {
    id,
    original_filename: 'fixture.csv',
    storage_path: outside,
    cleaned_storage_path: null,
  };
  await fs.writeFile(outside, 'n\n1');
  expect(store.datasetFile(row)).toBeNull();
  await fs.symlink(outside, local);
  expect(store.datasetFile(row)).toBeNull();
  await fs.unlink(local);
  await fs.writeFile(local, 'n\n2');
  expect(store.datasetFile(row)).toBe(local);
  expect(store.datasetFile({ ...row, id: 'ds_another' })).toBeNull();
  expect(store.datasetFile({ ...row, original_filename: 'other.csv' })).toBeNull();
  const cleaned = path.join(store.UPLOAD_DIR, id + '_cleaned.csv');
  await fs.symlink(outside, cleaned);
  expect(store.datasetFile({ ...row, cleaned_storage_path: cleaned }, 'cleaned')).toBeNull();
});

test('a missing cleaned copy does not prevent the original profile upgrade', async () => {
  const id = 'ds_missing_cleaned';
  const file = path.join(store.UPLOAD_DIR, id + '_fixture.csv');
  const missing = path.join(store.UPLOAD_DIR, id + '_cleaned.csv');
  const report = JSON.stringify({ beforeProfile: JSON.parse(old), afterProfile: JSON.parse(old) });
  await fs.writeFile(file, 'n\n1\n2');
  store.executeSql(
    `INSERT INTO datasets (id,user_id,name,original_filename,storage_path,cleaned_storage_path,row_count,col_count,columns_json,profile_json,quality_report_json,created_at,updated_at)
    VALUES (?, 'fixture','fixture','fixture.csv',?,?,2,1,'["n"]',?,?,'before','before')`,
    [id, file, missing, old, report],
  );
  profileWorker.mockReset().mockResolvedValue({ profile: current });
  const updated = await service.datasetWithProfile('fixture', id);
  expect(JSON.parse(updated!.profile_json)).toEqual(current);
  expect(updated!.cleaned_storage_path).toBe(missing);
  expect(updated!.quality_report_json).toBe(report);
  expect(service.usesLegacyProfile(updated!)).toBe(false);
  expect(profileWorker).toHaveBeenCalledTimes(1);
});
