import fs from 'fs';
import Papa from 'papaparse';
import { aiJson, Type } from '../providers/language.ts';
import { checkedCleaning, localCleaning, resultObject, textField } from './localAnalytics.ts';

export type MissingStrategy =
  | 'none'
  | 'drop_rows'
  | 'fill_mean'
  | 'fill_median'
  | 'fill_mode'
  | 'fill_constant';

export type OutlierStrategy = 'none' | 'cap_iqr' | 'remove_iqr';

export interface ColumnProfile {
  name: string;
  inferredType: 'integer' | 'number' | 'boolean' | 'date' | 'string' | 'identifier';
  nonNullCount: number;
  missingCount: number;
  missingPct: number;
  uniqueCount: number;
  sampleValues: string[];
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  q1?: number;
  q3?: number;
  skewness?: number;
  outlierCount: number;
  topValues: Array<{ value: string; count: number }>;
  histogram?: Array<{ bin: string; count: number }>;
}

export const DATASET_PROFILE_REVISION = 2;

export interface DatasetProfile {
  profileRevision?: number;
  rowCount: number;
  colCount: number;
  duplicateRowCount: number;
  totalMissingCells: number;
  totalCells: number;
  completenessPct: number;
  qualityScore: number;
  columns: ColumnProfile[];
  issues: Array<{
    severity: 'high' | 'medium' | 'low';
    column: string;
    issue: string;
    recommendation: string;
  }>;
}

export interface CleaningOptions {
  missingStrategy: MissingStrategy;
  columnStrategies?: Record<string, MissingStrategy>;
  customConstant?: string;
  removeDuplicates: boolean;
  trimWhitespace: boolean;
  standardizeTypes: boolean;
  outlierStrategy: OutlierStrategy;
}

export interface CleaningResult {
  cleanedCsv: string;
  headers: string[];
  previewOriginal: Record<string, string>[];
  previewCleaned: Record<string, string>[];
  beforeProfile: DatasetProfile;
  afterProfile: DatasetProfile;
  changes: Array<{ row: number; column?: string; before?: string; after?: string; removed?: boolean }>;
  changedCellCount: number;
  removedRowCount: number;
  operationsApplied: Array<{
    operation: string;
    detail: string;
    affectedCount: number;
  }>;
}

export function parseCsvText(csvText: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const input = csvText.replace(/^\uFEFF/, '').replace(/(?:\r\n|\r|\n)$/, '');
  const parsed = Papa.parse<string[]>(input, {
    skipEmptyLines: false,
    dynamicTyping: false,
  });
  const error = parsed.errors.find(entry => entry.code !== 'UndetectableDelimiter');
  if (error) throw new Error(`CSV record ${(error.row ?? 0) + 1}: ${error.message}. Check quoting and delimiters.`);
  const [heading, ...records] = parsed.data;
  const headers = (heading ?? []).map(name => name.trim());
  if (!headers.length || headers.some(name => !name)) throw new Error('CSV needs a non-empty name for every column in the header row.');
  if (new Set(headers.map(h => h.toLowerCase())).size !== headers.length) throw new Error('CSV column names must be unique. Rename repeated headers and upload again.');
  const rows = records.flatMap((record, index) => {
    if (headers.length > 1 && record.length === 1 && record[0] === '') return [];
    if (record.length !== headers.length) throw new Error(`CSV record ${index + 2} has ${record.length} fields. Expected ${headers.length}. Check delimiters and quote fields containing commas.`);
    return [Object.fromEntries(headers.map((name, i) => [name, record[i]])) as Record<string,string>];
  });
  return { headers, rows };
}

export function isMissingValue(val: string | undefined | null): boolean {
  if (val === undefined || val === null) return true;
  const t = val.trim().toLowerCase();
  return t === '' || t === 'null' || t === 'na' || t === 'n/a' || t === 'nan' || t === 'none';
}

function isBooleanString(val: string): boolean {
  const t = val.trim().toLowerCase();
  return ['true', 'false', 'yes', 'no', '0', '1'].includes(t);
}

export function numericValue(value: string): number | null {
  const text = value.trim();
  if (!/^[-+]?\$?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(text)) return null;
  const n = Number(text.replace(/[$,]/g, ''));
  return Number.isFinite(n) ? n : null;
}
const isNumericString = (v: string) => numericValue(v) !== null;
const toNumeric = (v: string) => numericValue(v)!;

export function isIdentifier(name: string, values: string[]) {
  const words = name.replace(/([a-z])([A-Z])/g, '$1_$2');
  return /(?:^|[^a-z0-9])(?:id|uuid|identifier|code|key|zip|postal)(?:$|[^a-z0-9])/i.test(words)
    || values.some(v => /^0\d+$/.test(v.trim()) || /^\d{16,}$/.test(v.trim()));
}

function isDateString(val: string): boolean {
  const t = val.trim();
  if (t.length < 6 || /^\d+$/.test(t)) return false;
  if (!/[-/\s,:]/.test(t)) return false;
  const parsed = Date.parse(t);
  return !Number.isNaN(parsed);
}

function isUnambiguousDateString(val: string): boolean {
  const t = val.trim();
  return /^(\d{4}[-/]\d{1,2}[-/]\d{1,2})(?:[T\s].*)?$/.test(t) ||
    /^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}$/.test(t);
}

function computeQuantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function profileDataset(
  headers: string[],
  rows: Record<string, string>[]
): DatasetProfile {
  const rowCount = rows.length;
  const colCount = headers.length;
  const totalCells = rowCount * colCount;
  let totalMissingCells = 0;

  // Duplicate detection (normalized row signature)
  const seenSignatures = new Set<string>();
  let duplicateRowCount = 0;
  for (const row of rows) {
    const sig = JSON.stringify(headers.map((h) => row[h] ?? ''));
    if (seenSignatures.has(sig)) {
      duplicateRowCount += 1;
    } else {
      seenSignatures.add(sig);
    }
  }

  const columns: ColumnProfile[] = [];
  const issues: DatasetProfile['issues'] = [];

  for (const col of headers) {
    const rawVals = rows.map((r) => r[col] ?? '');
    const nonMissing = rawVals.filter((v) => !isMissingValue(v));
    const missingCount = rowCount - nonMissing.length;
    totalMissingCells += missingCount;
    const missingPct = rowCount > 0 ? Number(((missingCount / rowCount) * 100).toFixed(2)) : 0;

    const freq = new Map<string, number>();
    for (const v of nonMissing) {
      const key = v.trim();
      freq.set(key, (freq.get(key) ?? 0) + 1);
    }
    const uniqueCount = freq.size;
    const topValues = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([value, count]) => ({ value, count }));

    // Infer type
    let inferredType: ColumnProfile['inferredType'] = 'string';
    if (nonMissing.length > 0) {
      const numericMatches = nonMissing.filter(isNumericString).length;
      const boolMatches = nonMissing.filter(isBooleanString).length;
      const dateMatches = nonMissing.filter(isDateString).length;

      if (isIdentifier(col, nonMissing)) {
        inferredType = 'identifier';
      } else if (numericMatches === nonMissing.length) {
        const nums = nonMissing.filter(isNumericString).map(toNumeric);
        const allInts = nums.every((n) => Number.isInteger(n));
        inferredType = allInts ? 'integer' : 'number';
      } else if (boolMatches === nonMissing.length) {
        inferredType = 'boolean';
      } else if (dateMatches === nonMissing.length) {
        inferredType = 'date';
      }
    }

    let min: number | undefined;
    let max: number | undefined;
    let mean: number | undefined;
    let median: number | undefined;
    let stdDev: number | undefined;
    let q1: number | undefined;
    let q3: number | undefined;
    let skewness: number | undefined;
    let histogram: Array<{ bin: string; count: number }> | undefined;
    let outlierCount = 0;

    if (inferredType === 'number' || inferredType === 'integer') {
      const nums = nonMissing
        .filter(isNumericString)
        .map(toNumeric)
        .sort((a, b) => a - b);

      if (nums.length > 0) {
        min = nums[0];
        max = nums[nums.length - 1];
        const sum = nums.reduce((acc, n) => acc + n, 0);
        mean = sum / nums.length;
        median = computeQuantile(nums, 0.5);
        const variance =
          nums.reduce((acc, n) => acc + (n - (mean ?? 0)) ** 2, 0) / nums.length;
        stdDev = Math.sqrt(variance);
        q1 = computeQuantile(nums, 0.25);
        q3 = computeQuantile(nums, 0.75);

        // Sample skewness (adjusted Fisher-Pearson standardized moment coefficient)
        if (nums.length >= 3) {
          const sampleVar =
            nums.reduce((acc, n) => acc + (n - (mean ?? 0)) ** 2, 0) / (nums.length - 1);
          const sampleStd = Math.sqrt(sampleVar);
          if (sampleStd > 0) {
            const m3 = nums.reduce(
              (acc, n) => acc + ((n - (mean ?? 0)) / sampleStd) ** 3,
              0
            );
            skewness = Number(
              ((nums.length / ((nums.length - 1) * (nums.length - 2))) * m3).toFixed(4)
            );
          }
        }

        // Compact histogram for Dataset Profiler distribution visualization
        const range = nums[nums.length - 1] - nums[0];
        if (range === 0) {
          histogram = [{ bin: String(min), count: nums.length }];
        } else {
          const binCount = Math.min(8, Math.max(4, Math.ceil(Math.sqrt(nums.length))));
          const step = range / binCount;
          const counts = new Array(binCount).fill(0);
          for (const val of nums) {
            const idx = Math.min(binCount - 1, Math.floor((val - nums[0]) / step));
            counts[idx] += 1;
          }
          const formatEdge = (v: number) =>
            Math.abs(v) >= 1000
              ? String(Math.round(v))
              : Number.isInteger(v)
              ? String(v)
              : v.toFixed(1);
          histogram = counts.map((count, i) => {
            const lo = nums[0] + i * step;
            const hi = nums[0] + (i + 1) * step;
            return { bin: `${formatEdge(lo)}–${formatEdge(hi)}`, count };
          });
        }

        const iqr = (q3 ?? 0) - (q1 ?? 0);
        if (nums.length >= 4) {
          const lower = (q1 ?? 0) - 1.5 * iqr;
          const upper = (q3 ?? 0) + 1.5 * iqr;
          outlierCount = nums.filter((n) => n < lower || n > upper).length;
        }
      }

      const malformedCount = nonMissing.filter((v) => !isNumericString(v)).length;
      if (malformedCount > 0) {
        issues.push({
          severity: 'medium',
          column: col,
          issue: `${malformedCount} non-numeric value(s) detected in numeric column.`,
          recommendation: 'Enable type standardization or impute invalid entries.',
        });
      }
    }

    // Detect whitespace issues
    const untrimmed = nonMissing.filter((v) => v !== v.trim()).length;
    if (untrimmed > 0) {
      issues.push({
        severity: 'low',
        column: col,
        issue: `${untrimmed} cell(s) have leading or trailing whitespace.`,
        recommendation: 'Enable whitespace trimming.',
      });
    }

    if (missingCount > 0) {
      issues.push({
        severity: missingPct > 20 ? 'high' : 'medium',
        column: col,
        issue: `${missingCount} missing value(s) (${missingPct}%).`,
        recommendation:
          inferredType === 'number' || inferredType === 'integer'
            ? 'Fill with median/mean or drop incomplete rows.'
            : 'Fill with mode or drop incomplete rows.',
      });
    }

    if (outlierCount > 0) {
      issues.push({
        severity: 'medium',
        column: col,
        issue: `${outlierCount} statistical outlier(s) outside 1.5×IQR fence.`,
        recommendation: 'Cap outliers to IQR bounds or review before modeling.',
      });
    }

    columns.push({
      name: col,
      inferredType,
      nonNullCount: nonMissing.length,
      missingCount,
      missingPct,
      uniqueCount,
      sampleValues: nonMissing.slice(0, 4),
      min,
      max,
      mean,
      median,
      stdDev,
      q1,
      q3,
      skewness,
      outlierCount,
      topValues,
      histogram,
    });
  }

  if (duplicateRowCount > 0) {
    issues.unshift({
      severity: 'high',
      column: 'All Columns',
      issue: `${duplicateRowCount} exact duplicate row(s) detected.`,
      recommendation: 'Enable duplicate row removal.',
    });
  }

  const completenessPct =
    totalCells > 0 ? Number((((totalCells - totalMissingCells) / totalCells) * 100).toFixed(1)) : 100;
  const dupPenalty = rowCount > 0 ? (duplicateRowCount / rowCount) * 25 : 0;
  const qualityScore = totalCells ? Math.max(0, Math.min(100, Math.round(completenessPct - dupPenalty))) : 0;

  return {
    profileRevision: DATASET_PROFILE_REVISION,
    rowCount,
    colCount,
    duplicateRowCount,
    totalMissingCells,
    totalCells,
    completenessPct,
    qualityScore,
    columns,
    issues,
  };
}

export function cleanDataset(
  csvText: string,
  options: CleaningOptions
): CleaningResult {
  const { headers, rows: originalRows } = parseCsvText(csvText);
  const beforeProfile = profileDataset(headers, originalRows);
  const operationsApplied: CleaningResult['operationsApplied'] = [];

  const strategies = ['none','drop_rows','fill_mean','fill_median','fill_mode','fill_constant'];
  if (!strategies.includes(options.missingStrategy) || !['none','cap_iqr','remove_iqr'].includes(options.outlierStrategy)) throw new Error('Choose a supported cleaning rule.');
  for (const [column, strategy] of Object.entries(options.columnStrategies ?? {})) {
    const field = beforeProfile.columns.find(c => c.name === column);
    if (!field || !strategies.includes(strategy)) throw new Error(`Invalid missing-value override for ${column}.`);
    if (['fill_mean','fill_median'].includes(strategy) && field.mean === undefined) throw new Error(`Mean and median require a numeric measurement in ${column}.`);
  }
  if ([options.missingStrategy, ...Object.values(options.columnStrategies ?? {})].includes('fill_constant') && !options.customConstant?.trim()) throw new Error('Enter a non-empty replacement constant.');
  let working = originalRows.map((r) => ({ ...r }));
  const sourceRows = new Map(working.map((row, i) => [row, i]));

  // 1. Trim whitespace
  if (options.trimWhitespace) {
    let trimmedCells = 0;
    for (const row of working) {
      for (const h of headers) {
        const val = row[h] ?? '';
        const trimmed = val.trim();
        if (trimmed !== val) {
          row[h] = trimmed;
          trimmedCells += 1;
        }
      }
    }
    if (trimmedCells > 0) {
      operationsApplied.push({
        operation: 'Trim Whitespace',
        detail: 'Removed leading and trailing spaces from string cells.',
        affectedCount: trimmedCells,
      });
    }
  }

  // 2. Remove duplicates
  if (options.removeDuplicates) {
    const seen = new Set<string>();
    const deduped: Record<string, string>[] = [];
    let removed = 0;
    for (const row of working) {
      const sig = JSON.stringify(headers.map((h) => row[h] ?? ''));
      if (seen.has(sig)) {
        removed += 1;
      } else {
        seen.add(sig);
        deduped.push(row);
      }
    }
    working = deduped;
    if (removed > 0) {
      operationsApplied.push({
        operation: 'Remove Duplicates',
        detail: 'Dropped exact duplicate records while preserving first occurrence.',
        affectedCount: removed,
      });
    }
  }

  // 3. Standardize types
  if (options.standardizeTypes) {
    let coerced = 0;
    for (const colProfile of beforeProfile.columns) {
      const col = colProfile.name;
      if (colProfile.inferredType === 'number' || colProfile.inferredType === 'integer') {
        for (const row of working) {
          const v = row[col];
          if (!isMissingValue(v) && isNumericString(v)) {
            const num = toNumeric(v);
            const normalized =
              colProfile.inferredType === 'integer' ? String(Math.round(num)) : String(num);
            if (normalized !== v) {
              row[col] = normalized;
              coerced += 1;
            }
          }
        }
      } else if (colProfile.inferredType === 'date') {
        for (const row of working) {
          const v = row[col];
          // Do not guess whether a date such as 03/04/2025 is March 4 or April 3.
          if (!isMissingValue(v) && isUnambiguousDateString(v) && isDateString(v) && !/[T:]\d/.test(v)) {
            const iso = new Date(v).toISOString().slice(0, 10);
            if (iso !== v) {
              row[col] = iso;
              coerced += 1;
            }
          }
        }
      } else if (colProfile.inferredType === 'boolean') {
        for (const row of working) {
          const v = row[col]?.trim().toLowerCase() ?? '';
          if (v === 'yes' || v === '1' || v === 'true') {
            if (row[col] !== 'true') {
              row[col] = 'true';
              coerced += 1;
            }
          } else if (v === 'no' || v === '0' || v === 'false') {
            if (row[col] !== 'false') {
              row[col] = 'false';
              coerced += 1;
            }
          }
        }
      }
    }
    if (coerced > 0) {
      operationsApplied.push({
        operation: 'Standardize Data Types',
        detail: 'Changed the displayed CSV value for numeric, date or boolean fields. Identifiers keep their original text.',
        affectedCount: coerced,
      });
    }
  }

  // 4. Missing value treatment
  // First check columns configured for drop_rows
  const dropCols = headers.filter((h) => {
    const strat = options.columnStrategies && Object.hasOwn(options.columnStrategies,h) ? options.columnStrategies[h] : options.missingStrategy;
    return strat === 'drop_rows';
  });

  if (dropCols.length > 0) {
    const beforeLen = working.length;
    working = working.filter((row) => dropCols.every((c) => !isMissingValue(row[c])));
    const dropped = beforeLen - working.length;
    if (dropped > 0) {
      operationsApplied.push({
        operation: 'Drop Incomplete Rows',
        detail: `Removed rows containing missing values in: ${dropCols.join(', ')}.`,
        affectedCount: dropped,
      });
    }
  }

  // Now impute columns configured for fill_*
  let filledTotal = 0;
  for (const colProfile of profileDataset(headers, working).columns) {
    const col = colProfile.name;
    const strat = options.columnStrategies && Object.hasOwn(options.columnStrategies,col) ? options.columnStrategies[col] : options.missingStrategy;
    if (strat === 'none' || strat === 'drop_rows') continue;

    let fillVal: string | null = null;
    if (strat === 'fill_mean' && colProfile.mean !== undefined) {
      fillVal = String(colProfile.mean);
    } else if (strat === 'fill_median' && colProfile.median !== undefined) {
      fillVal = String(colProfile.median);
    } else if (strat === 'fill_mode') {
      fillVal = colProfile.topValues[0]?.value ?? null;
    } else if (strat === 'fill_constant') {
      fillVal = options.customConstant!.trim();
    }

    if (fillVal !== null) {
      for (const row of working) {
        if (isMissingValue(row[col]) && row[col] !== fillVal) {
          row[col] = fillVal;
          filledTotal += 1;
        }
      }
    }
  }
  if (filledTotal > 0) {
    operationsApplied.push({
      operation: 'Impute Missing Values',
      detail: `Filled missing cells using selected strategy (${options.missingStrategy}).`,
      affectedCount: filledTotal,
    });
  }

  // 5. Outlier handling
  if (options.outlierStrategy !== 'none') {
    let outlierHandled = 0;
    for (const colProfile of beforeProfile.columns) {
      if (colProfile.inferredType !== 'number' && colProfile.inferredType !== 'integer') continue;
      if (colProfile.q1 === undefined || colProfile.q3 === undefined) continue;
      const iqr = colProfile.q3 - colProfile.q1;
      if (colProfile.nonNullCount < 4) continue;
      const lower = colProfile.q1 - 1.5 * iqr;
      const upper = colProfile.q3 + 1.5 * iqr;

      if (options.outlierStrategy === 'cap_iqr') {
        for (const row of working) {
          const val = row[colProfile.name];
          if (!isMissingValue(val) && isNumericString(val)) {
            const num = toNumeric(val);
            if (num < lower) {
              row[colProfile.name] = String(
                colProfile.inferredType === 'integer' ? Math.ceil(lower) : lower
              );
              outlierHandled += 1;
            } else if (num > upper) {
              row[colProfile.name] = String(
                colProfile.inferredType === 'integer' ? Math.floor(upper) : upper
              );
              outlierHandled += 1;
            }
          }
        }
      } else if (options.outlierStrategy === 'remove_iqr') {
        const beforeCount = working.length;
        working = working.filter((row) => {
          const val = row[colProfile.name];
          if (isMissingValue(val) || !isNumericString(val)) return true;
          const num = toNumeric(val);
          return num >= lower && num <= upper;
        });
        outlierHandled += beforeCount - working.length;
      }
    }

    if (outlierHandled > 0) {
      operationsApplied.push({
        operation:
          options.outlierStrategy === 'cap_iqr' ? 'Cap Statistical Outliers (IQR)' : 'Remove Outlier Rows (IQR)',
        detail: 'Applied 1.5×IQR fence rule across numeric columns.',
        affectedCount: outlierHandled,
      });
    }
  }

  const changes: CleaningResult['changes'] = [];
  let changedCellCount = 0;
  const kept = new Set(working);
  for (const [row, i] of sourceRows) {
    if (!kept.has(row)) {
      if (changes.length < 50) changes.push({ row: i + 1, removed: true });
    } else {
      for (const column of headers) if (originalRows[i][column] !== row[column]) {
        changedCellCount++;
        if (changes.length < 50) changes.push({ row: i + 1, column, before: originalRows[i][column], after: row[column] });
      }
    }
  }
  const afterProfile = profileDataset(headers, working);
  const cleanedCsv =
    working.length > 0
      ? Papa.unparse(working, {
          columns: headers,
          quotes: (value: unknown) => value === '',
          header: true,
          newline: '\n',
        })
      : Papa.unparse({ fields: headers, data: [] }, { newline: '\n' });

  return {
    cleanedCsv,
    changes,
    changedCellCount,
    removedRowCount: originalRows.length - working.length,
    headers,
    previewOriginal: originalRows.slice(0, 50),
    previewCleaned: working.slice(0, 50),
    beforeProfile,
    afterProfile,
    operationsApplied,
  };
}

export function readDatasetPreview(filePath: string, limit = 50): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const csvText = fs.readFileSync(filePath, 'utf-8');
  const parsed = parseCsvText(csvText);
  return {
    headers: parsed.headers,
    rows: parsed.rows.slice(0, limit),
  };
}

export async function recommendCleaningPlan(profile: DatasetProfile): Promise<{
  summary: string;
  recommendedOptions: CleaningOptions;
  columnNotes: Array<{ column: string; advice: string }>;
}> {
  const compactProfile = {
    rowCount: profile.rowCount,
    duplicateRowCount: profile.duplicateRowCount,
    qualityScore: profile.qualityScore,
    columns: profile.columns.map((c) => ({
      name: c.name,
      type: c.inferredType,
      missingCount: c.missingCount,
      outlierCount: c.outlierCount,
      uniqueCount: c.uniqueCount,
    })),
  };

  return aiJson({
    capability: 'cleaning',
    prompt: `Analyze this dataset profile and recommend a safe, explainable data cleaning plan:\n${JSON.stringify(
      compactProfile,
      null,
      2,
    )}`,
    schema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        recommendedOptions: {
          type: Type.OBJECT,
          properties: {
            missingStrategy: {
              type: Type.STRING,
              description:
                'One of: none, drop_rows, fill_mean, fill_median, fill_mode, fill_constant',
            },
            removeDuplicates: { type: Type.BOOLEAN },
            trimWhitespace: { type: Type.BOOLEAN },
            standardizeTypes: { type: Type.BOOLEAN },
            outlierStrategy: {
              type: Type.STRING,
              description: 'One of: none, cap_iqr, remove_iqr',
            },
          },
          required: [
            'missingStrategy',
            'removeDuplicates',
            'trimWhitespace',
            'standardizeTypes',
            'outlierStrategy',
          ],
        },
        columnNotes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              column: { type: Type.STRING },
              advice: { type: Type.STRING },
            },
            required: ['column', 'advice'],
          },
        },
      },
      required: ['summary', 'recommendedOptions', 'columnNotes'],
    },
    system: 'Suggest reviewable operations grounded in the supplied profile.',
    validate(raw) {
      const response = resultObject(raw),
        names = profile.columns.map((c) => c.name);
      if (!Array.isArray(response.columnNotes)) throw new Error('Missing cleaning notes.');
      const recommendedOptions = checkedCleaning(response.recommendedOptions, names);
      const columnNotes = response.columnNotes.map((value) => {
        const note = resultObject(value),
          column = textField(note.column);
        const actual = profile.columns.find((c) => c.name === column);
        if (!actual) throw new Error('Unknown column in cleaning notes.');
        textField(note.advice);
        const strategy =
          recommendedOptions.columnStrategies?.[column] ?? recommendedOptions.missingStrategy;
        const advice =
          [actual.missingCount + ' missing', actual.outlierCount + ' IQR flags'].join(', ') +
          '. Missing-value rule: ' +
          strategy.replaceAll('_', ' ') +
          '.';
        return { column, advice };
      });
      for (const col of profile.columns) {
        const rule = recommendedOptions.columnStrategies?.[col.name];
        if ((rule === 'fill_mean' || rule === 'fill_median') && col.mean === undefined)
          throw new Error('Numeric imputation needs numeric values.');
      }
      textField(response.summary);
      return { summary: localCleaning(profile).summary, recommendedOptions, columnNotes };
    },
    local: () => localCleaning(profile),
  });
}
