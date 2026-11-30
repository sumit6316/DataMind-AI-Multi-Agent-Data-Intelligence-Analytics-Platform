import { describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  cleanDataset,
  parseCsvText,
  profileDataset,
} from '../server/agents/cleaningAgent.ts';
import { buildChartData } from '../server/agents/visualizationAgent.ts';
import {
  executeReadOnlySqlite,
  registerCsvAsSqlite,
  validateReadOnlySql,
} from '../server/agents/sqlAgent.ts';
import { chunkDocumentText } from '../server/agents/ragAgent.ts';
import { hashPassword, verifyPassword } from '../server/auth.ts';

describe('DataMind Auth Security', () => {
  it('hashes and verifies passwords with per-user salts', () => {
    const hash1 = hashPassword('S3curePass!2026');
    const hash2 = hashPassword('S3curePass!2026');
    expect(hash1).not.toBe(hash2);
    expect(verifyPassword('S3curePass!2026', hash1)).toBe(true);
    expect(verifyPassword('WrongPass', hash1)).toBe(false);
  });
});

describe('Data Cleaning Agent', () => {
  const sampleCsv = `id,region,amount
1, North ,$100.00
1, North ,$100.00
2,South,200
3,South,
4,East,150
5,East,9500`;

  it('profiles missing values, duplicates, skewness, histograms, and quality score accurately', () => {
    const { headers, rows } = parseCsvText(sampleCsv);
    const profile = profileDataset(headers, rows);
    expect(profile.rowCount).toBe(6);
    expect(profile.colCount).toBe(3);
    expect(profile.duplicateRowCount).toBe(1);
    expect(profile.totalMissingCells).toBe(1);
    expect(profile.qualityScore).toBeLessThan(100);
    const amountCol = profile.columns.find((c) => c.name === 'amount');
    expect(amountCol?.mean).toBeDefined();
    expect(amountCol?.median).toBe(150);
    expect(amountCol?.missingCount).toBe(1);
    expect(amountCol?.skewness).toBeGreaterThan(1);
    expect(amountCol?.histogram?.length).toBeGreaterThan(0);
  });

  it('removes duplicates, trims whitespace, standardizes currency, and imputes missing values', () => {
    const result = cleanDataset(sampleCsv, {
      missingStrategy: 'fill_median',
      removeDuplicates: true,
      trimWhitespace: true,
      standardizeTypes: true,
      outlierStrategy: 'cap_iqr',
    });

    expect(result.afterProfile.duplicateRowCount).toBe(0);
    expect(result.afterProfile.totalMissingCells).toBe(0);
    expect(result.afterProfile.rowCount).toBe(5);
    expect(result.afterProfile.qualityScore).toBeGreaterThan(
      result.beforeProfile.qualityScore
    );
    expect(result.operationsApplied.length).toBeGreaterThanOrEqual(3);
  });

  it('serializes cleaned CSV in valid RFC-4180 format preserving commas, quotes, and headers', () => {
    const csvWithCommas = `id,customer,note\n1,"Acme, Corp","Said ""hello"""\n2,"Beta LLC",`;
    const result = cleanDataset(csvWithCommas, {
      missingStrategy: 'fill_constant',
      customConstant: 'None',
      removeDuplicates: true,
      trimWhitespace: true,
      standardizeTypes: false,
      outlierStrategy: 'none',
    });

    const reparsed = parseCsvText(result.cleanedCsv);
    expect(reparsed.headers).toEqual(['id', 'customer', 'note']);
    expect(reparsed.rows[0].customer).toBe('Acme, Corp');
    expect(reparsed.rows[0].note).toBe('Said "hello"');
    expect(reparsed.rows[1].note).toBe('None');
  });

  it('preserves leading-zero identifiers and ambiguous date displays during type normalization', () => {
    const result = cleanDataset(
      `account_id,reported_on,amount\n00125,03/04/2026,"$1,200.00"\n00126,04/05/2026,$900.00`,
      {
        missingStrategy: 'none',
        removeDuplicates: false,
        trimWhitespace: true,
        standardizeTypes: true,
        outlierStrategy: 'none',
      }
    );
    const reparsed = parseCsvText(result.cleanedCsv);
    expect(reparsed.rows[0].account_id).toBe('00125');
    expect(reparsed.rows[0].reported_on).toBe('03/04/2026');
    expect(reparsed.rows[0].amount).toBe('1200');
  });
});

describe('Visualization Agent', () => {
  it('aggregates bar charts and computes histogram bins from CSV', () => {
    const tmpFile = path.join(os.tmpdir(), `datamind_viz_${Date.now()}.csv`);
    fs.writeFileSync(
      tmpFile,
      `region,revenue\nNorth,100\nNorth,200\nSouth,150\nEast,300\n`,
      'utf-8'
    );
    try {
      const bar = buildChartData(tmpFile, {
        chartType: 'bar',
        xAxis: 'region',
        yAxis: 'revenue',
        aggregation: 'sum',
        sortBy: 'value_desc',
      });
      expect(bar.data).toEqual([
        { label: 'North', value: 300 },
        { label: 'East', value: 300 },
        { label: 'South', value: 150 },
      ]);

      const hist = buildChartData(tmpFile, {
        chartType: 'histogram',
        xAxis: 'revenue',
        yAxis: 'revenue',
        aggregation: 'none',
        bins: 4,
      });
      expect(hist.data.length).toBe(4);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it('supports meaningful record-count charts without aggregating identifier values', () => {
    const tmpFile = path.join(os.tmpdir(), `datamind_count_${Date.now()}.csv`);
    fs.writeFileSync(tmpFile, `id,species\n1,setosa\n2,setosa\n3,versicolor\n`, 'utf-8');
    try {
      const chart = buildChartData(tmpFile, {
        chartType: 'bar',
        xAxis: 'species',
        yAxis: 'species',
        aggregation: 'count',
        sortBy: 'value_desc',
      });
      expect(chart.data).toEqual([
        { label: 'setosa', value: 2 },
        { label: 'versicolor', value: 1 },
      ]);
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });
});

describe('SQL Agent Read-Only Guard & Execution', () => {
  it('allows valid SELECT and WITH queries while blocking destructive statements', () => {
    expect(validateReadOnlySql('SELECT * FROM customers LIMIT 5;').valid).toBe(true);
    expect(
      validateReadOnlySql('WITH cte AS (SELECT 1 AS x) SELECT * FROM cte').valid
    ).toBe(true);
    expect(validateReadOnlySql('DROP TABLE customers').valid).toBe(false);
    expect(validateReadOnlySql('DELETE FROM orders WHERE order_id = 1').valid).toBe(
      false
    );
    expect(
      validateReadOnlySql('SELECT * FROM customers; DROP TABLE orders;').valid
    ).toBe(false);
    expect(validateReadOnlySql('PRAGMA table_info(customers)').valid).toBe(false);
  });

  it('converts CSV into SQLite and executes read-only SELECT queries', async () => {
    const tmpCsv = path.join(os.tmpdir(), `datamind_sql_${Date.now()}.csv`);
    fs.writeFileSync(tmpCsv, `city,sales\nAustin,420\nDenver,580\nAustin,180\n`, 'utf-8');
    let sqlitePath = '';
    try {
      const created = await registerCsvAsSqlite(tmpCsv, `test_sql_${Date.now()}`, 'cities');
      sqlitePath = created.sqlitePath;
      expect(created.schema[0].tableName).toBe('cities');
      const res = await executeReadOnlySqlite(
        sqlitePath,
        'SELECT city, SUM(sales) AS total FROM cities GROUP BY city ORDER BY total DESC'
      );
      expect(res.rows).toEqual([
        { city: 'Austin', total: 600 },
        { city: 'Denver', total: 580 },
      ]);
    } finally {
      if (fs.existsSync(tmpCsv)) fs.unlinkSync(tmpCsv);
      if (sqlitePath && fs.existsSync(sqlitePath)) fs.unlinkSync(sqlitePath);
    }
  });
});

describe('RAG Document Chunking', () => {
  it('splits long text into overlapping chunks with page estimates', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i + 1} provides analytical metrics.`).join(' ');
    const chunks = chunkDocumentText(text, 3, 300, 50);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0].pageEstimate).toBeGreaterThanOrEqual(1);
  });

  it('assigns exact page numbers when per-page text array is provided', () => {
    const pages = [
      'Page one discusses Q1 revenue growth in North America.',
      'Page two breaks down hardware margins and enterprise adoption.',
      'Page three highlights retention risks and H2 priorities.',
    ];
    const chunks = chunkDocumentText(pages.join('\n\n'), 3, 850, 150, pages);
    expect(chunks).toHaveLength(3);
    expect(chunks[0].pageEstimate).toBe(1);
    expect(chunks[1].pageEstimate).toBe(2);
    expect(chunks[2].pageEstimate).toBe(3);
    expect(pages[1]).toContain(chunks[1].text);
  });
});
