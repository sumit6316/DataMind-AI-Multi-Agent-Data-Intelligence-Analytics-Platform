import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cleanDataset,
  parseCsvText,
  profileDataset,
  type CleaningOptions,
} from '../server/agents/cleaningAgent';
import { buildChartData } from '../server/agents/visualizationAgent';

const options: CleaningOptions = {
  missingStrategy: 'fill_median',
  trimWhitespace: true,
  standardizeTypes: true,
  removeDuplicates: true,
  outlierStrategy: 'none',
};

describe('Data workflow regressions', () => {
  it('keeps identifiers, ambiguous dates, mixed values and text nulls while auditing each change', () => {
    const csv =
      'Id,date,value,empty,mixed\n001,03/04/2026,0.000011,,a\n001,03/04/2026,0.000011,,a\n002,04/05/2026,0.000014,,1\n003,05/06/2026,,, 1 ';
    const result = cleanDataset(csv, options);
    expect(result.afterProfile.rowCount).toBe(3);
    expect(result.beforeProfile.columns[0].inferredType).toBe('identifier');
    expect(result.beforeProfile.columns[0].mean).toBeUndefined();
    expect(result.previewCleaned[0]).toMatchObject({ Id: '001', date: '03/04/2026', empty: '' });
    expect(Number(result.previewCleaned[2].value)).toBeCloseTo(0.0000125, 12);
    expect(result.changedCellCount).toBe(2);
    expect(result.changes).toContainEqual({ row: 2, removed: true });
    expect(result.changes).toContainEqual({ row: 4, column: 'mixed', before: ' 1 ', after: '1' });
    expect(result.changes.every((c) => c.column !== 'empty')).toBe(true);
  });

  it('preserves quoted commas, quoted newlines, escaped quotes and empty multi-column records', () => {
    const csv = 'code,note\r\n007,"comma, quote ""and""\nline"\r\n,\r\n008,  end ';
    const { rows } = parseCsvText(csv);
    expect(rows[0].note).toBe('comma, quote "and"\nline');
    expect(rows[1]).toEqual({ code: '', note: '' });
    expect(rows[2].note).toBe('  end ');
    expect(
      parseCsvText(cleanDataset(csv, { ...options, trimWhitespace: false }).cleanedCsv).rows,
    ).toEqual(rows);
  });

  it('retains explicit missing cells in a single-column CSV after export and re-import', () => {
    const csv = 'value\n10\n""\n';
    const result = cleanDataset(csv, {...options, missingStrategy:'none'});
    expect(result.beforeProfile.totalMissingCells).toBe(1);
    expect(parseCsvText(result.cleanedCsv).rows).toEqual([{value:'10'},{value:''}]);
  });

  it.each(['a,a\n1,2', 'a,\n1,2', 'a,b\n1,2,3', 'a,b\n1', 'a,b\n1,"unclosed'])(
    'rejects malformed headers and ragged records',
    (csv) => {
      expect(() => parseCsvText(csv)).toThrow(/CSV/i);
    },
  );

  it('treats statistical flags independently from structural quality and undefined skewness', () => {
    const { headers, rows } = parseCsvText('measurement\n5\n5\n5\n5\n90');
    const profile = profileDataset(headers, rows);
    expect(profile.columns[0].outlierCount).toBe(1);
    expect(profile.qualityScore).toBe(85);
    expect(profileDataset(headers, rows.slice(0, 1)).columns[0].skewness).toBeUndefined();
    expect(profileDataset(headers, rows.slice(0, 3)).columns[0].skewness).toBeUndefined();
  });

  it('validates chart fields, sorts before limiting and never substitutes zero for a missing measurement', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'chart-fixture-'));
    const file = path.join(dir, 'records.csv');
    writeFileSync(file, 'Id,group,value\n001,A,2\n002,B,4\n003,A,\n004,B,1');
    try {
      const cfg = {
        chartType: 'bar',
        xAxis: 'group',
        yAxis: 'value',
        aggregation: 'none',
        sortBy: 'value_desc',
      } as const;
      expect(buildChartData(file, cfg).data.map((point) => point.value)).toEqual([4, 2, 1]);
      expect(
        buildChartData(file, {
          ...cfg,
          aggregation: 'count',
          filterColumn: 'group',
          filterOperator: 'equals',
          filterValue: 'A',
        }).data,
      ).toEqual([{ label: 'A', value: 2 }]);
      expect(() => buildChartData(file, { ...cfg, yAxis: 'Id', aggregation: 'sum' })).toThrow(
        /numeric measurement/,
      );
      expect(() => buildChartData(file, { ...cfg, xAxis: 'unknown' })).toThrow(/axis fields/);
    } finally {
      unlinkSync(file);
      rmdirSync(dir);
    }
  });
});
