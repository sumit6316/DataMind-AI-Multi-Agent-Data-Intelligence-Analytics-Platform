import fs from 'fs';
import path from 'path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ensureDirectories, getSqlJs } from '../db/store.ts';
import { isMissingValue, numericValue, parseCsvText, profileDataset } from './cleaningAgent.ts';
import { aiJson, Type } from '../providers/language.ts';
import { localSql, resultObject, textField } from './localAnalytics.ts';
import { reviewSql } from './sqlReview.ts';

export interface TableSchema {
  tableName: string;
  rowCount: number;
  columns: Array<{ name: string; type: string; pk: boolean }>;
}

export interface SqlGenerationResult {
  sql: string;
  explanation: string;
  optimizationTips: string[];
  isValidReadOnly: boolean;
  validationError?: string;
}

export interface SqlExecutionResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  executionMs: number;
  truncated: boolean;
}

const FORBIDDEN_KEYWORDS =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|GRANT|REVOKE|EXEC|EXECUTE|MERGE|CALL)\b/i;

export function validateReadOnlySql(rawSql: string): {
  valid: boolean;
  cleanedSql: string;
  error?: string;
} {
  if (!rawSql || !rawSql.trim()) {
    return { valid: false, cleanedSql: '', error: 'SQL query cannot be empty.' };
  }

  // Tokenize strings, quoted names, and comments before examining statement structure.
  const tokens = rawSql.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n\r]*|\/\*[\s\S]*?\*\/|[A-Za-z_][A-Za-z_0-9]*|\s+|./gs) ?? [];
  const code = tokens.map(token => {
    if (token.startsWith('--') || token.startsWith('/*')) return ' ';
    if (["'", '"', '`', '['].includes(token[0])) return ' ? ';
    return token;
  }).join('').trim().replace(/;\s*$/, '').trim();
  const trimmed = rawSql.trim();
  if (code.includes(';')) return { valid: false, cleanedSql: trimmed, error: 'Run one read-only statement at a time.' };

  if (!/^(SELECT|WITH)\b/i.test(code)) {
    return {
      valid: false,
      cleanedSql: trimmed,
      error: 'Only read-only SELECT or WITH queries are permitted.',
    };
  }

  const match = code.match(FORBIDDEN_KEYWORDS);
  if (match) {
    return {
      valid: false,
      cleanedSql: trimmed,
      error: `Keyword "${match[1].toUpperCase()}" is blocked in read-only mode.`,
    };
  }

  return { valid: true, cleanedSql: trimmed };
}

export async function introspectSqliteSchema(sqlitePath: string): Promise<TableSchema[]> {
  const SQL = await getSqlJs();
  const buffer = fs.readFileSync(sqlitePath);
  const db = new SQL.Database(buffer);
  try {
    const tablesRes = db.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    );
    const tableNames = (tablesRes[0]?.values ?? []).map((r: unknown[]) => String(r[0]));
    const schemas: TableSchema[] = [];

    for (const tableName of tableNames) {
      const safeIdent = tableName.replace(/"/g, '""');
      const colsRes = db.exec(`PRAGMA table_info("${safeIdent}")`);
      const columns = (colsRes[0]?.values ?? []).map((row: unknown[]) => ({
        name: String(row[1]),
        type: String(row[2] || 'TEXT'),
        pk: Number(row[5]) > 0,
      }));
      const countRes = db.exec(`SELECT COUNT(*) FROM "${safeIdent}"`);
      const rowCount = Number(countRes[0]?.values?.[0]?.[0] ?? 0);
      schemas.push({ tableName, rowCount, columns });
    }
    return schemas;
  } finally {
    db.close();
  }
}

export async function registerCsvAsSqlite(
  csvPath: string,
  targetDbName: string,
  tableName: string
): Promise<{ sqlitePath: string; schema: TableSchema[] }> {
  ensureDirectories();
  const SQL = await getSqlJs();
  const csvText = fs.readFileSync(csvPath, 'utf-8');
  const { headers, rows } = parseCsvText(csvText);
  const profile = profileDataset(headers, rows);

  const safeTable = tableName.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^(\d)/, 't_$1') || 'dataset';
  const safeFile = targetDbName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const sqlitePath = path.resolve(DATA_DIR, `${safeFile}.sqlite`);
  if (!sqlitePath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid database target path');
  }

  const db = new SQL.Database();
  const colDefs = profile.columns
    .map((c) => {
      const colName = c.name.replace(/"/g, '""');
      const sqlType =
        c.inferredType === 'integer'
          ? 'INTEGER'
          : c.inferredType === 'number'
          ? 'REAL'
          : 'TEXT';
      return `"${colName}" ${sqlType}`;
    })
    .join(', ');

  db.run(`CREATE TABLE "${safeTable}" (${colDefs});`);

  const placeholders = headers.map(() => '?').join(', ');
  const colList = headers.map((h) => `"${h.replace(/"/g, '""')}"`).join(', ');
  const insertSql = `INSERT INTO "${safeTable}" (${colList}) VALUES (${placeholders})`;
  const stmt = db.prepare(insertSql);

  for (const row of rows) {
    const values = profile.columns.map((c) => {
      const raw = row[c.name] ?? '';
      if (isMissingValue(raw)) return null;
      if (c.inferredType === 'integer' || c.inferredType === 'number') {
        return numericValue(raw) ?? raw;
      }
      return raw;
    });
    stmt.run(values);
  }
  stmt.free();

  fs.writeFileSync(sqlitePath, Buffer.from(db.export()));
  db.close();

  const schema = await introspectSqliteSchema(sqlitePath);
  return { sqlitePath, schema };
}

export async function generateSqlFromNaturalLanguage(
  question: string,
  schema: TableSchema[],
  dialect = 'SQLite',
): Promise<SqlGenerationResult> {
  const schemaText = schema
    .map(
      (t) =>
        `Table "${t.tableName}" (${t.rowCount} rows): ${t.columns
          .map((c) => `${c.name} ${c.type}${c.pk ? ' PRIMARY KEY' : ''}`)
          .join(', ')}`,
    )
    .join('\n');

  const result = await aiJson({
    capability: 'sql',
    prompt: `Database dialect: ${dialect}\nSchema:\n${schemaText}\n\nQuestion: "${question}"\nGenerate a clean, read-only SELECT query using exact table and column names from the schema.`,
    schema: {
      type: Type.OBJECT,
      properties: {
        sql: { type: Type.STRING },
        explanation: { type: Type.STRING },
        optimizationTips: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['sql', 'explanation', 'optimizationTips'],
    },
    system:
      'Draft one read-only query. Describe its operations, without reporting unexecuted results.',
    async validate(raw) {
      const v = resultObject(raw);
      const { sql, explanation } = await reviewSql(textField(v.sql), schema, dialect);
      if (
        !Array.isArray(v.optimizationTips) ||
        v.optimizationTips.some((t) => typeof t !== 'string')
      )
        throw new Error('Invalid SQL guidance.');
      textField(v.explanation);
      return { sql, explanation, optimizationTips: v.optimizationTips as string[] };
    },
    local: () => localSql(question, schema, dialect),
  });
  return { ...result, isValidReadOnly: true };
}

export async function executeReadOnlySqlite(
  sqlitePath: string,
  rawSql: string,
  maxRows = 500
): Promise<SqlExecutionResult> {
  const validation = validateReadOnlySql(rawSql);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid SQL query.');
  }

  if (rawSql.length > 32_768) throw new Error('Query is too long. Limit the statement to 32,768 characters.');
  const start = performance.now();
  return new Promise<SqlExecutionResult>((resolve, reject) => {
    const child = fork(fileURLToPath(new URL('./sqlQuery.cjs', import.meta.url)), [], {
      execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {},
    });
    const deadline = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Query exceeded the 5-second execution limit. Add a filter or simplify the query.'));
    }, 5_000);
    child.once('message', (result: Omit<SqlExecutionResult, 'executionMs'> & {error?: string}) => {
      clearTimeout(deadline);
      if (result.error) reject(new Error(result.error));
      else resolve({...result, executionMs: Number((performance.now() - start).toFixed(2))});
    });
    child.once('error', error => { clearTimeout(deadline); reject(error); });
    child.once('exit', () => {
      clearTimeout(deadline);
      reject(new Error('The query worker stopped before returning results.'));
    });
    child.send({ path: sqlitePath, sql: validation.cleanedSql, limit: Math.max(1, Math.min(500, maxRows)) });
  });
}
