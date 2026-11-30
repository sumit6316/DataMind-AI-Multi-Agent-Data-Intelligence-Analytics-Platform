import { mkdtempSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { TableSchema } from '../server/agents/sqlAgent';

const directory = mkdtempSync(path.join(os.tmpdir(), 'datamind-offline-analytics-'));
const csv = 'Id,region,amount\n001,East,10\n001,East,10\n002,West,\n003,West,30';
const table: TableSchema = {
  tableName: 'sales',
  rowCount: 4,
  columns: [
    { name: 'Id', type: 'TEXT', pk: false },
    { name: 'region', type: 'TEXT', pk: false },
    { name: 'amount', type: 'REAL', pk: false },
  ],
};
const owner = 'fixture',
  id = 'ds_offline';
let sql: typeof import('../server/agents/sqlAgent'),
  review: typeof import('../server/agents/sqlReview'),
  cleaning: typeof import('../server/agents/cleaningAgent'),
  chart: typeof import('../server/agents/visualizationAgent'),
  chat: typeof import('../server/agents/orchestrator'),
  store: typeof import('../server/db/store');
let file: string;
beforeAll(async () => {
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('DATAMIND_OLLAMA_DISABLED', '1');
  vi.stubEnv('MONGODB_URI', '');
  vi.stubEnv('PYTHON_AI_SERVICE_URL', '');
  vi.stubEnv('DATAMIND_DATA_DIR', directory);
  [sql, review, cleaning, chart, chat, store] = await Promise.all([
    import('../server/agents/sqlAgent'),
    import('../server/agents/sqlReview'),
    import('../server/agents/cleaningAgent'),
    import('../server/agents/visualizationAgent'),
    import('../server/agents/orchestrator'),
    import('../server/db/store'),
  ]);
  await store.initStore();
  file = path.join(store.UPLOAD_DIR, id + '_sales.csv');
  await writeFile(file, csv);
  const { headers, rows } = cleaning.parseCsvText(csv),
    profile = cleaning.profileDataset(headers, rows);
  store.executeSql(
    'INSERT INTO datasets(id,user_id,name,original_filename,storage_path,row_count,col_count,columns_json,profile_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    [
      id,
      owner,
      'Sales',
      'sales.csv',
      file,
      4,
      3,
      JSON.stringify(headers),
      JSON.stringify(profile),
      'now',
      'now',
    ],
  );
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

it('drafts and executes aggregates with the exact schema, encoded filters and identifier text', async () => {
  const { sqlitePath } = await sql.registerCsvAsSqlite(file, 'db_test', 'sales');
  const result = await sql.generateSqlFromNaturalLanguage(
    'total amount by region where amount >= 10',
    [table],
  );
  expect(result.isValidReadOnly).toBe(true);
  const records = await sql.executeReadOnlySqlite(sqlitePath, result.sql);
  expect(records.rows).toEqual([
    { region: 'East', sum_amount: 20 },
    { region: 'West', sum_amount: 30 },
  ]);
  const ids = await sql.generateSqlFromNaturalLanguage('print all ids', [table]);
  expect((await sql.executeReadOnlySqlite(sqlitePath, ids.sql)).rows[0]).toEqual({ Id: '001' });
  await expect(
    sql.generateSqlFromNaturalLanguage('average nonexistent by region', [table]),
  ).rejects.toThrow();
});
it('validates scopes before conversion, preserves the execution guard and offers real schema corrections', async () => {
  await expect(review.reviewSql('DELETE FROM sales', [table])).rejects.toThrow(/read-only/);
  await expect(review.reviewSql('SELECT amunt FROM sales', [table])).rejects.toThrow(/amount/);
  await expect(review.reviewSql('SELECT "not_real" FROM sales', [table])).rejects.toThrow();
  const checked = await review.reviewSql(
    'WITH t AS (SELECT region FROM sales) SELECT region FROM t',
    [table],
  );
  expect(checked.sql).toContain('region');
  const ready =
    spawnSync(process.env.DATAMIND_PYTHON || path.resolve('.venv/bin/python'), [
      '-I',
      '-c',
      'import sqlglot',
    ]).status === 0;
  if (ready) {
    const converted = await review.reviewSql(
      'SELECT IFNULL(amount, 0) FROM sales',
      [table],
      'sqlite',
      'postgresql',
    );
    expect(converted.sql).toMatch(/COALESCE/i);
    expect(converted.parser).toBe('sqlglot');
  }
  const restore = process.env.DATAMIND_PYTHON;
  process.env.DATAMIND_PYTHON = path.join(directory, 'uninstalled-python');
  try {
    const fallback = await review.reviewSql('SELECT region FROM sales', [table]);
    expect(fallback.parser).toBe('sqlite');
    await expect(review.reviewSql('SELECT "ghost" FROM sales', [table])).rejects.toThrow(/ghost/);
    await expect(
      review.reviewSql('SELECT amount FROM sales', [table], 'sqlite', 'mysql'),
    ).rejects.toThrow(/SQLGlot/);
  } finally {
    if (restore) process.env.DATAMIND_PYTHON = restore;
    else delete process.env.DATAMIND_PYTHON;
  }
});
it('suggests evidence-based cleaning and computes chart values from the selected CSV', async () => {
  const { headers, rows } = cleaning.parseCsvText(csv),
    profile = cleaning.profileDataset(headers, rows);
  const suggestion = await cleaning.recommendCleaningPlan(profile);
  expect(suggestion.recommendedOptions).toMatchObject({
    removeDuplicates: true,
    outlierStrategy: 'none',
    columnStrategies: { amount: 'fill_median' },
  });
  const { config } = await chart.generateChartFromPrompt(
    file,
    'bar chart of total amount by region',
  );
  expect(chart.buildChartData(file, config).data).toEqual([
    { label: 'East', value: 20 },
    { label: 'West', value: 30 },
  ]);
  const recommended=await chart.generateChartFromPrompt(file,'Suggest a chart');
  expect(recommended.config).toMatchObject({xAxis:'region',aggregation:'count'});
  await expect(chart.generateChartFromPrompt(file,'sum of unknown measure by region')).rejects.toThrow();
});
it('routes offline chat to owned measured facts and limits unrelated conversation honestly', async () => {
  const profile = await chat.runOrchestrator({
    userId: owner,
    datasetId: id,
    message: 'Interpret the amount distribution',
  });
  expect(profile.agentUsed).toBe('profile');
  expect(profile.reply).toContain('median 10');
  const plan = await chat.runOrchestrator({
    userId: owner,
    datasetId: id,
    message: 'Remove duplicates',
  });
  expect(plan.artifact?.type).toBe('cleaning_plan');
  expect(plan.reply).toContain('4 → 3');
  const greeting = await chat.runOrchestrator({ userId: owner, message: 'hi' });
  expect(greeting.reply).toContain('Select a dataset');
  await expect(
    chat.runOrchestrator({ userId: 'other', datasetId: id, message: 'profile this dataset' }),
  ).rejects.toThrow(/no longer available/);
});

it('recovers when an available provider returns a plausible shape with invented fields', async () => {
  const gemini = await import('../server/lib/gemini');
  const gateway = await import('../server/providers/providerGateway');
  const key = vi.spyOn(gemini, 'isGeminiConfigured').mockReturnValue(true);
  const output = vi.spyOn(gemini, 'generateJson').mockResolvedValue({
    sql: 'SELECT nonexistent FROM sales',
    explanation: 'Draft query.',
    optimizationTips: [],
    chartType: 'bar',
    xAxis: 'imaginary',
    yAxis: 'amount',
    aggregation: 'sum',
    sortBy: 'none',
    title: 'Test',
    xLabel: 'Category',
    yLabel: 'Amount',
    rationale: 'Test',
    summary: 'Test',
    recommendedOptions: {},
    columnNotes: [],
  });
  try {
    const projected = await sql.generateSqlFromNaturalLanguage('print all ids', [table]);
    expect(projected.sql).toContain('Id');
    expect(gateway.lastProvider('sql')).toBe('rules');
    const series = await chart.generateChartFromPrompt(file, 'sum of amount by region');
    expect(series.config.xAxis).toBe('region');
    expect(gateway.lastProvider('chart')).toBe('rules');
    const { headers, rows } = cleaning.parseCsvText(csv);
    const plan = await cleaning.recommendCleaningPlan(cleaning.profileDataset(headers, rows));
    expect(plan.recommendedOptions.removeDuplicates).toBe(true);
    expect(gateway.lastProvider('cleaning')).toBe('rules');
    expect(output).toHaveBeenCalledTimes(3);
  } finally {
    output.mockRestore();
    key.mockRestore();
  }
});

it('skips non-loopback classifier endpoints before sending the chat message', async () => {
  const { isPythonClassifierConfigured, pythonClassifierEndpoint } = await import('../server/providers/classifierEndpoint');
  const previous = process.env.PYTHON_AI_SERVICE_URL;
  const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected outbound call'));
  try {
    for (const configured of [
      'https://external.example/classifier',
      'https://localhost.external.example',
      'http://localhost@external.example',
      'http://user:secret@127.0.0.1:8000',
      'file:///tmp/classifier',
      'http://localhost:8000/?target=external',
      'http://localhost:8000/#redirect',
      'invalid URL',
    ]) {
      process.env.PYTHON_AI_SERVICE_URL = configured;
      expect(isPythonClassifierConfigured()).toBe(false);
      expect((await chat.runOrchestrator({ userId: owner, message: 'Hi there' })).agentUsed).toBe('general_analyst');
    }
    expect(fetcher).not.toHaveBeenCalled();
    for (const configured of ['http://localhost:8000', 'https://[::1]:8000/api', 'http://127.0.0.1:8000/api/']) {
      process.env.PYTHON_AI_SERVICE_URL = configured;
      expect(isPythonClassifierConfigured()).toBe(true);
      expect(pythonClassifierEndpoint()).toBe(configured.replace(/\/$/, '') + '/classify');
    }
  } finally {
    fetcher.mockRestore();
    if (previous === undefined) delete process.env.PYTHON_AI_SERVICE_URL;
    else process.env.PYTHON_AI_SERVICE_URL = previous;
  }
});

it('cancels, validates and circuit-breaks the optional classifier before model fallback', async () => {
  const { lastProvider } = await import('../server/providers/providerGateway');
  const previous = process.env.PYTHON_AI_SERVICE_URL;
  process.env.PYTHON_AI_SERVICE_URL = 'http://127.0.0.1:8877';
  const fetcher = vi.spyOn(globalThis, 'fetch');
  const input = { userId: owner, datasetId: id, message: 'Can you take a look?' };
  let began!: () => void;
  const started = new Promise<void>((resolve) => {
    began = resolve;
  });
  try {
    fetcher.mockImplementationOnce(async (_url, options) => {
      began();
      return new Promise((_, reject) =>
        options!.signal!.addEventListener('abort', () => reject(new Error('cancelled')), {
          once: true,
        }),
      );
    });
    const controller = new AbortController();
    const pending = chat.runOrchestrator({ ...input, signal: controller.signal });
    await started;
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:8877/classify', expect.objectContaining({redirect: 'error'}));
    controller.abort();
    await expect(pending).rejects.toThrow(/cancel/i);
    fetcher.mockResolvedValueOnce(Response.json({ agent: 'profile' }));
    expect((await chat.runOrchestrator(input)).agentUsed).toBe('profile');
    expect(lastProvider('classification')).toBe('python-classifier');
    fetcher.mockResolvedValueOnce(Response.json({ agent: 'nonexistent' }));
    expect((await chat.runOrchestrator(input)).agentUsed).toBe('general_analyst');
    expect((await chat.runOrchestrator(input)).agentUsed).toBe('general_analyst');
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally {
    fetcher.mockRestore();
    if (previous === undefined) delete process.env.PYTHON_AI_SERVICE_URL;
    else process.env.PYTHON_AI_SERVICE_URL = previous;
  }
});
