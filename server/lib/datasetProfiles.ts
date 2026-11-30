import { DATASET_PROFILE_REVISION, type DatasetProfile } from '../agents/cleaningAgent.ts';
import { datasetFile, executeSql, queryAll, queryOne, type DatasetRecord } from '../db/store.ts';
import { runDatasetJob } from './datasetJobs.ts';

const pending = new Map<string, Promise<void>>();
type Report = {
  beforeProfile?: DatasetProfile;
  afterProfile?: DatasetProfile;
  [key: string]: unknown;
};
const current = (profile?: DatasetProfile) =>
  (profile?.profileRevision ?? 0) >= DATASET_PROFILE_REVISION;

export function usesLegacyProfile(row: DatasetRecord) {
  if (!current(JSON.parse(row.profile_json))) return true;
  if (!datasetFile(row, 'cleaned')) return false;
  const report: Report | null = row.quality_report_json && JSON.parse(row.quality_report_json);
  return !current(report?.beforeProfile) || !current(report?.afterProfile);
}

async function upgrade(row: DatasetRecord) {
  const originalPath = datasetFile(row);
  if (!originalPath) return;
  const cleanedPath = datasetFile(row, 'cleaned');
  const previous: Report | null = row.quality_report_json && JSON.parse(row.quality_report_json);
  const saved: DatasetProfile = JSON.parse(row.profile_json);
  const original = current(saved)
    ? saved
    : (await runDatasetJob({ op: 'profile', path: originalPath })).profile;
  let report = previous;
  if (cleanedPath) {
    const cleaned = current(previous?.afterProfile)
      ? previous!.afterProfile
      : (await runDatasetJob({ op: 'profile', path: cleanedPath })).profile;
    report = { operationsApplied: [], ...previous, beforeProfile: original, afterProfile: cleaned };
  }
  // A cleaning run can replace the bytes at the same path. Compare its report
  // and revision as well as the paths before committing this worker's snapshot.
  executeSql(
    `UPDATE datasets SET profile_json=?, quality_report_json=?, storage_path=?, cleaned_storage_path=?,
        row_count=?, col_count=?, columns_json=?
      WHERE id=? AND user_id=? AND updated_at=? AND storage_path=? AND cleaned_storage_path IS ?
        AND profile_json=? AND quality_report_json IS ?`,
    [
      JSON.stringify(original),
      report ? JSON.stringify(report) : null,
      originalPath,
      cleanedPath ?? row.cleaned_storage_path,
      original.rowCount,
      original.colCount,
      JSON.stringify(original.columns.map((c) => c.name)),
      row.id,
      row.user_id,
      row.updated_at,
      row.storage_path,
      row.cleaned_storage_path,
      row.profile_json,
      row.quality_report_json,
    ],
  );
}

async function ensureProfile(row: DatasetRecord) {
  if (!usesLegacyProfile(row)) return;
  let work = pending.get(row.id);
  if (!work) {
    work = (async () => {
      await upgrade(row);
      const latest = queryOne<DatasetRecord>('SELECT * FROM datasets WHERE id=? AND user_id=?', [
        row.id,
        row.user_id,
      ]);
      if (
        latest &&
        usesLegacyProfile(latest) &&
        (latest.updated_at !== row.updated_at ||
          latest.quality_report_json !== row.quality_report_json ||
          latest.cleaned_storage_path !== row.cleaned_storage_path)
      ) {
        await upgrade(latest);
      }
    })()
      .catch(() => {
        // Kept as a visibly labeled cached snapshot if the file is offline or invalid.
        // A later request can retry after the original file has been restored.
      })
      .finally(() => pending.delete(row.id));
    pending.set(row.id, work);
  }
  await work;
}

export async function datasetsWithProfiles(userId: string, sort: 'created_at' | 'updated_at') {
  const read = () =>
    queryAll<DatasetRecord>(`SELECT * FROM datasets WHERE user_id=? ORDER BY ${sort} DESC`, [
      userId,
    ]);
  const rows = read();
  const legacy = rows.filter(usesLegacyProfile);
  if (!legacy.length) return rows;
  // A catalog of any size reserves at most one worker at a time per request.
  for (const row of legacy) await ensureProfile(row);
  return read();
}

export async function datasetWithProfile(userId: string, id: string) {
  const read = () =>
    queryOne<DatasetRecord>('SELECT * FROM datasets WHERE user_id=? AND id=?', [userId, id]);
  const row = read();
  if (!row || !usesLegacyProfile(row)) return row;
  await ensureProfile(row);
  return read();
}
