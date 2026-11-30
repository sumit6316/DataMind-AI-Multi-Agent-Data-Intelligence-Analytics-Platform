import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getSqlJs } from '../db/store.ts';
import { CapabilityUnavailable, currentProviderSignal } from '../providers/providerGateway.ts';
import { validateReadOnlySql, type TableSchema } from './sqlAgent.ts';

const helper = fileURLToPath(new URL('../../python_service/sql_tools.py', import.meta.url));
const venv = fileURLToPath(new URL('../../.venv/bin/python', import.meta.url));
let activeParsers = 0;
export const sqlDialects = ['sqlite', 'postgresql', 'mysql'] as const;
type Dialect = (typeof sqlDialects)[number];
export const quoted = (name: string) => '"' + name.replaceAll('"', '""') + '"';

function dialect(name: string): Dialect {
  const folded = name.toLowerCase();
  if (!sqlDialects.includes(folded as Dialect))
    throw new Error('Choose SQLite, PostgreSQL or MySQL.');
  return folded as Dialect;
}

async function viaParser(
  input: object,
): Promise<{ sql?: string; unavailable?: boolean; error?: string; explanation?: string }> {
  const signal = currentProviderSignal();
  signal?.throwIfAborted();
  if (activeParsers >= 4)
    throw new CapabilityUnavailable(
      'sql',
      'Other SQL reviews are running. Retry this query shortly.',
    );
  activeParsers++;
  try {
    return await new Promise<{
      sql?: string;
      unavailable?: boolean;
      error?: string;
      explanation?: string;
    }>((resolve, reject) => {
      const python = process.env.DATAMIND_PYTHON || (existsSync(venv) ? venv : 'python3');
      const child = spawn(python, ['-I', helper], {
        stdio: ['pipe', 'pipe', 'ignore'],
        signal,
        killSignal: 'SIGKILL',
      });
      let output = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('SQL validation timed out. Simplify the statement.'));
      }, 5000);
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.length > 100000) child.kill();
      });
      child.once('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (error.code === 'ENOENT') resolve({ unavailable: true });
        else reject(error);
      });
      child.once('close', () => {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(output));
        } catch {
          reject(new Error('The SQL parser returned an unreadable result.'));
        }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(input));
    });
  } finally {
    activeParsers--;
  }
}

function correction(error: string, schema: TableSchema[]) {
  const token =
    error.match(/(?:column|table)\s+['"`]?([\w.-]+)/i)?.[1] ??
    error.match(/no such (?:column|table): (\S+)/i)?.[1];
  if (!token || token.length > 128) return '';
  const source = token.toLowerCase().split('.').at(-1)!;
  const choices = schema.flatMap((t) => [t.tableName, ...t.columns.map((c) => c.name)]);
  let best = '',
    distance = 4;
  for (const name of choices) {
    const target = name.toLowerCase();
    if (target === source || Math.abs(source.length - target.length) > 2 || target.length > 128)
      continue;
    let previous = Array.from({ length: target.length + 1 }, (_, i) => i);
    for (let i = 1; i <= source.length; i++) {
      const row = [i];
      for (let j = 1; j <= target.length; j++)
        row[j] = Math.min(
          row[j - 1] + 1,
          previous[j] + 1,
          previous[j - 1] + Number(source[i - 1] !== target[j - 1]),
        );
      previous = row;
    }
    if (previous[target.length] < distance) {
      distance = previous[target.length];
      best = name;
    }
  }
  return best && distance <= Math.max(1, Math.floor(source.length / 3))
    ? ' Did you mean ' + best + '?'
    : '';
}

export async function reviewSql(
  sql: string,
  schema: TableSchema[],
  sourceName = 'sqlite',
  targetName = sourceName,
) {
  if (typeof sql !== 'string' || sql.length > 32768)
    throw new Error('Enter a query of at most 32,768 characters.');
  const guard = validateReadOnlySql(sql);
  if (!guard.valid) throw new Error(guard.error);
  const source = dialect(sourceName),
    target = dialect(targetName);
  const parsed = await viaParser({ sql: guard.cleanedSql, schema, source, target });
  if (parsed.error)
    throw new Error(
      'Check table and column names and SQL syntax. ' +
        parsed.error +
        correction(parsed.error, schema),
    );
  if (!parsed.unavailable && typeof parsed.sql !== 'string')
    throw new Error('SQL validation did not return a statement.');
  if (parsed.unavailable && source !== target)
    throw new CapabilityUnavailable('sql',
      'Dialect conversion requires the local SQLGlot package. Install python_service/requirements-sql.txt in the server Python environment.',
    );
  const result = parsed.sql ?? guard.cleanedSql;
  const finalGuard = validateReadOnlySql(result);
  if (!finalGuard.valid) throw new Error(finalGuard.error);
  if (target === 'sqlite' || parsed.unavailable) {
    // Compile against an empty, privately constructed schema. No workspace
    // rows are read. SQLite's legacy double-quoted-string mode requires a
    // conservative check for unresolved quoted names when SQLGlot is absent.
    const SQL = await getSqlJs(),
      scratch = new SQL.Database();
    try {
      const names = new Set<string>();
      for (const { tableName, columns } of schema) {
        names.add(tableName.toLowerCase());
        for (const col of columns) names.add(col.name.toLowerCase());
        scratch.run(
          'CREATE TABLE ' +
            quoted(tableName) +
            ' (' +
            columns.map((c) => quoted(c.name)).join(', ') +
            ')',
        );
      }
      if (parsed.unavailable) {
        if (/\bsqlite_(?:schema|master|temp_master|temp_schema)\b/i.test(sql))
          throw new Error('Use the tables listed in the selected schema.');
        for (const m of sql.matchAll(/\bAS\s+"((?:[^"]|"")+)"/gi))
          names.add(m[1].replaceAll('""', '"').toLowerCase());
        for (const m of sql.matchAll(/'(?:[^']|'')*'|"((?:[^"]|"")+)"/g))
          if (m[1] && !names.has(m[1].replaceAll('""', '"').toLowerCase()))
            throw new Error('Unknown quoted column or table: ' + m[1]);
      }
      const stmt = scratch.prepare('EXPLAIN QUERY PLAN ' + result);
      stmt.free();
    } catch (error) {
      const problem = error instanceof Error ? error.message : 'Invalid query.';
      throw new Error('Check the selected schema: ' + problem + correction(problem, schema));
    } finally {
      scratch.close();
    }
  }
  return {
    sql: result,
    explanation: parsed.explanation || 'A read-only query compiled against the selected schema.',
    parser: parsed.unavailable ? 'sqlite' : 'sqlglot',
    source,
    target,
  };
}
