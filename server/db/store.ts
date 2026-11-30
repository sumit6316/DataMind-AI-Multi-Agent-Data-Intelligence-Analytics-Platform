import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import { Db as MongoDb, MongoClient } from 'mongodb';

export const DATA_DIR = path.resolve(process.env.DATAMIND_DATA_DIR || path.join(process.cwd(), 'data'));
export const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
export const DB_FILE = path.resolve(DATA_DIR, 'datamind.sqlite');
export const DEMO_DB_FILE = path.resolve(DATA_DIR, 'demo_retail.sqlite');

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: string;
  is_demo: number;
  created_at: string;
}

export interface DatasetRecord {
  id: string;
  user_id: string;
  name: string;
  original_filename: string;
  storage_path: string;
  cleaned_storage_path: string | null;
  row_count: number;
  col_count: number;
  columns_json: string;
  profile_json: string;
  quality_report_json: string | null;
  is_demo: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: string;
  user_id: string;
  name: string;
  original_filename: string;
  storage_path: string;
  page_count: number;
  char_count: number;
  full_text: string;
  chunks_json: string;
  pages_json?: string | null;
  summary: string | null;
  is_demo: number;
  created_at: string;
}

export interface DbConnectionRecord {
  id: string;
  user_id: string;
  name: string;
  db_type: string;
  sqlite_path: string | null;
  host: string | null;
  port: number | null;
  database_name: string | null;
  username: string | null;
  read_only: number;
  schema_json: string;
  is_demo: number;
  created_at: string;
}

export interface TaskRecord {
  id: string;
  user_id: string;
  agent_type: string;
  title: string;
  status: string;
  input_json: string;
  output_json: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ChatSessionRecord {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageRecord {
  id: string;
  session_id: string;
  user_id: string;
  role: string;
  agent_used: string | null;
  content: string;
  attachments_json: string | null;
  artifact_json: string | null;
  created_at: string;
}

let sqlJsInstance: Awaited<ReturnType<typeof initSqlJs>> | null = null;
let appDb: Database | null = null;
let mongoClient: MongoClient | null = null;
let mongoDb: MongoDb | null = null;
let storageBackend: 'sqlite' | 'mongodb' = 'sqlite';

const MIRRORED_TABLES = [
  { table: 'users', pk: 'id' },
  { table: 'sessions', pk: 'token' },
  { table: 'datasets', pk: 'id' },
  { table: 'documents', pk: 'id' },
  { table: 'db_connections', pk: 'id' },
  { table: 'tasks', pk: 'id' },
  { table: 'chat_sessions', pk: 'id' },
  { table: 'chat_messages', pk: 'id' },
  { table: 'contact_messages', pk: 'id' },
] as const;

export function getStorageBackend(): 'sqlite' | 'mongodb' {
  return storageBackend;
}

export function getMongoDb(): MongoDb | null {
  return mongoDb;
}

export async function getSqlJs() {
  if (!sqlJsInstance) {
    sqlJsInstance = await initSqlJs();
  }
  return sqlJsInstance;
}

export function ensureDirectories() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export function persistAppDb() {
  if (!appDb) return;
  const data = appDb.export();
  const stagingFile = DB_FILE + '.tmp';
  fs.writeFileSync(stagingFile, Buffer.from(data));
  fs.renameSync(stagingFile, DB_FILE);
}

async function hydrateSqliteFromMongo(db: Database, mdb: MongoDb): Promise<void> {
  for (const { table } of MIRRORED_TABLES) {
    const docs = await mdb.collection(table).find({}).toArray();
    for (const doc of docs) {
      const cleanDoc: Record<string, SqlValue> = {};
      for (const [k, v] of Object.entries(doc)) {
        if (k === '_id') continue;
        cleanDoc[k] = (v as SqlValue) ?? null;
      }
      const cols = Object.keys(cleanDoc);
      if (cols.length === 0) continue;
      const placeholders = cols.map(() => '?').join(', ');
      const colNames = cols.map((c) => `"${c}"`).join(', ');
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO ${table} (${colNames}) VALUES (${placeholders})`
      );
      stmt.run(cols.map((c) => cleanDoc[c]));
      stmt.free();
    }
  }
}

let mirrorQueue = Promise.resolve();

export async function initStore(): Promise<void> {
  ensureDirectories();

  const SQL = await getSqlJs();
  const hasLocalDatabase = fs.existsSync(DB_FILE);
  if (hasLocalDatabase) {
    const buffer = fs.readFileSync(DB_FILE);
    appDb = new SQL.Database(buffer);
  } else {
    appDb = new SQL.Database();
  }

  appDb.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'analyst',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      cleaned_storage_path TEXT,
      row_count INTEGER NOT NULL,
      col_count INTEGER NOT NULL,
      columns_json TEXT NOT NULL,
      profile_json TEXT NOT NULL,
      quality_report_json TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      page_count INTEGER NOT NULL,
      char_count INTEGER NOT NULL,
      full_text TEXT NOT NULL,
      chunks_json TEXT NOT NULL,
      pages_json TEXT,
      summary TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS db_connections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      db_type TEXT NOT NULL,
      sqlite_path TEXT,
      host TEXT,
      port INTEGER,
      database_name TEXT,
      username TEXT,
      read_only INTEGER NOT NULL DEFAULT 1,
      schema_json TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      agent_type TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      input_json TEXT NOT NULL,
      output_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      agent_used TEXT,
      content TEXT NOT NULL,
      attachments_json TEXT,
      artifact_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const documentColumns = appDb.exec('PRAGMA table_info(documents)')[0]?.values ?? [];
  if (!documentColumns.some(row => row[1] === 'pages_json')) appDb.run('ALTER TABLE documents ADD COLUMN pages_json TEXT');

  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim()) {
    try {
      mongoClient = new MongoClient(process.env.MONGODB_URI.trim(), {
        serverSelectionTimeoutMS: 3000,
      });
      await mongoClient.connect();
      mongoDb = mongoClient.db('datamind');
      storageBackend = 'mongodb';
      if (!hasLocalDatabase) await hydrateSqliteFromMongo(appDb, mongoDb);
    } catch {
      console.warn('MongoDB could not be opened. Using the local SQLite database.');
      await mongoClient?.close().catch(() => {});
      mongoClient = null;
      mongoDb = null;
      storageBackend = 'sqlite';
    }
  }

  executeSql("UPDATE tasks SET status = 'failed', error_message = ?, completed_at = ? WHERE status = 'running'",
    ['The server restarted before the task finished. Open the tool to retry.', new Date().toISOString()]);
  await ensureDemoRetailSqlite();
  await relocateWorkspaceFiles();
}

export function queryAll<T = Record<string, SqlValue>>(
  sql: string,
  params: SqlValue[] = []
): T[] {
  if (!appDb) throw new Error('Database not initialized');
  const stmt = appDb.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as unknown as T);
  }
  stmt.free();
  return rows;
}

export function queryOne<T = Record<string, SqlValue>>(
  sql: string,
  params: SqlValue[] = []
): T | null {
  const rows = queryAll<T>(sql, params);
  return rows[0] ?? null;
}

export function executeSql(sql: string, params: SqlValue[] = []): void {
  if (!appDb) throw new Error('Database not initialized');
  const write = /^\s*(insert\s+(?:or\s+\w+\s+)?into|update|delete\s+from)\s+(\w+)\b/i.exec(sql);
  const target = mongoDb && MIRRORED_TABLES.find(t => t.table === write?.[2].toLowerCase());
  if (target && mongoDb) {
    const deleting = /^delete/i.test(write![1]);
    const changed = queryAll<Record<string, SqlValue>>(sql.trim().replace(/;$/, '') + ' RETURNING *', params);
    const collection = mongoDb.collection(target.table);
    if (changed.length) {
      mirrorQueue = mirrorQueue.then(async () => {
        for (const row of changed) {
          const filter = { [target.pk]: row[target.pk] };
          if (deleting) await collection.deleteOne(filter);
          else await collection.updateOne(filter, { $set: row }, { upsert:true });
        }
      }).catch(() => { console.warn('MongoDB mirror write failed for ' + target.table + '. The local copy is saved.'); });
    }
  } else {
    appDb.run(sql, params);
  }
  persistAppDb();
}

export function safeResolveUploadPath(filename: string): string {
  const sanitized = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolved = path.resolve(UPLOAD_DIR, sanitized);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) || fs.lstatSync(UPLOAD_DIR).isSymbolicLink()) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

// Resolve recorded filenames only in this installation. Never follow an old absolute path.
function ownedLocalFile(directory: string, stored: string | null, expected: string): string | null {
  if (!stored || !expected || path.win32.basename(stored) !== expected || path.basename(expected) !== expected) return null;
  const candidate = path.join(directory, expected);
  try {
    if (fs.lstatSync(directory).isSymbolicLink() || !fs.lstatSync(candidate).isFile()) return null;
    return fs.realpathSync(candidate) === path.join(fs.realpathSync(directory), expected) ? candidate : null;
  } catch { return null; }
}

export function documentFile(doc: Pick<DocumentRecord, 'id'|'original_filename'|'storage_path'>): string | null {
  if (!/^doc_[a-zA-Z0-9_-]+$/.test(doc.id)) return null;
  const expected = doc.id + '_' + path.win32.basename(doc.original_filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  return ownedLocalFile(UPLOAD_DIR, doc.storage_path, expected);
}

type DatasetFileRecord = Pick<DatasetRecord,'id'|'original_filename'|'storage_path'|'cleaned_storage_path'>;

export function cleanedDatasetFilename(row: Pick<DatasetRecord,'id'|'original_filename'>): string {
  // Keep historical names for existing files, while reserving a separate
  // output for an upload whose own name is cleaned.csv.
  const name = path.win32.basename(row.original_filename).toLowerCase();
  return row.id + (name === 'cleaned.csv' ? '.cleaned.csv' : '_cleaned.csv');
}

export function datasetFile(row: DatasetFileRecord, version: 'original'|'cleaned' = 'original'): string | null {
  if (!/^ds_[a-zA-Z0-9_-]+$/.test(row.id)) return null;
  const original = row.id + '_' + path.win32.basename(row.original_filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const legacyCleaned = row.id + '_cleaned.csv';
  if (original.toLowerCase() === legacyCleaned.toLowerCase() && path.win32.basename(row.cleaned_storage_path ?? '') === legacyCleaned) {
    const cleaned = ownedLocalFile(UPLOAD_DIR, row.cleaned_storage_path, legacyCleaned);
    if (version === 'cleaned') return cleaned;
    const source = ownedLocalFile(UPLOAD_DIR, row.storage_path, original);
    // Old versions could overwrite cleaned.csv; on case-sensitive filesystems
    // an upper-case variant can still be a separate, recoverable original.
    return original === legacyCleaned || (source && cleaned && fs.realpathSync(source) === fs.realpathSync(cleaned)) ? null : source;
  }
  return version === 'original' ? ownedLocalFile(UPLOAD_DIR, row.storage_path, original)
    : ownedLocalFile(UPLOAD_DIR, row.cleaned_storage_path, cleanedDatasetFilename(row));
}

export function connectionFile(connection: Pick<DbConnectionRecord, 'id'|'db_type'|'sqlite_path'|'is_demo'>): string | null {
  if (connection.db_type !== 'sqlite' || !/^db_[a-zA-Z0-9_-]+$/.test(connection.id)) return null;
  if (connection.is_demo && path.win32.basename(connection.sqlite_path || '') === path.basename(DEMO_DB_FILE)) {
    return ownedLocalFile(DATA_DIR, connection.sqlite_path, path.basename(DEMO_DB_FILE));
  }
  return ownedLocalFile(DATA_DIR, connection.sqlite_path, connection.id + '.sqlite');
}

async function relocateWorkspaceFiles(): Promise<void> {
  const datasets = queryAll<DatasetFileRecord>('SELECT id, original_filename, storage_path, cleaned_storage_path FROM datasets');
  for (const row of datasets) {
    const original = datasetFile(row) ?? row.storage_path;
    const cleaned = datasetFile(row,'cleaned') ?? row.cleaned_storage_path;
    if (original !== row.storage_path || cleaned !== row.cleaned_storage_path)
      executeSql('UPDATE datasets SET storage_path=?, cleaned_storage_path=? WHERE id=?',[original,cleaned,row.id]);
  }
  for (const conn of queryAll<DbConnectionRecord>('SELECT id, db_type, sqlite_path, is_demo FROM db_connections WHERE sqlite_path IS NOT NULL')) {
    const file = connectionFile(conn);
    if (file && file !== conn.sqlite_path) executeSql('UPDATE db_connections SET sqlite_path=? WHERE id=?',[file,conn.id]);
  }
  type LegacySource = Pick<DocumentRecord, 'id'|'original_filename'|'storage_path'> & {has_pages: number};
  const documents = queryAll<LegacySource>('SELECT id,original_filename,storage_path,pages_json IS NOT NULL AS has_pages FROM documents');
  for (const doc of documents) {
    const file = documentFile(doc);
    if (!file) continue;
    if (file !== doc.storage_path) executeSql('UPDATE documents SET storage_path=? WHERE id=?',[file,doc.id]);
    if (doc.has_pages) continue;
    const {extractDocumentText,chunkDocumentText} = await import('../agents/ragAgent.ts');
    try {
      const source = await extractDocumentText(file, doc.original_filename);
      if (!source.text) continue;
      const chunks = chunkDocumentText(source.text,source.pageCount,850,150,source.pages);
      const saved = queryOne<{chunks_json:string}>('SELECT chunks_json FROM documents WHERE id=?',[doc.id]);
      const byText = new Map((JSON.parse(saved?.chunks_json || '[]') as typeof chunks).map(c => [c.text,c]));
      for (const chunk of chunks) {
        const previous = byText.get(chunk.text);
        if (previous?.embeddings) chunk.embeddings = previous.embeddings;
        // Older unlabelled vectors cannot be assigned a model identity safely.
      }
      executeSql('UPDATE documents SET pages_json=?, chunks_json=?, full_text=?, char_count=?, page_count=? WHERE id=?',
        [JSON.stringify(source.pages),JSON.stringify(chunks),source.text,source.text.length,source.pageCount,doc.id]);
    } catch { /* An unreadable original remains usable through its saved text. */ }
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export async function ensureDemoRetailSqlite(): Promise<string> {
  if (fs.existsSync(DEMO_DB_FILE)) return DEMO_DB_FILE;
  const SQL = await getSqlJs();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE customers (
      customer_id INTEGER PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      region TEXT NOT NULL,
      segment TEXT NOT NULL,
      signup_date TEXT NOT NULL
    );
    CREATE TABLE products (
      product_id INTEGER PRIMARY KEY,
      product_name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit_price REAL NOT NULL,
      stock_qty INTEGER NOT NULL
    );
    CREATE TABLE orders (
      order_id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL,
      order_date TEXT NOT NULL,
      status TEXT NOT NULL,
      total_amount REAL NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
    );
    CREATE TABLE order_items (
      item_id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      line_total REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(order_id),
      FOREIGN KEY (product_id) REFERENCES products(product_id)
    );
  `);

  const customers = [
    [1, 'Elena Rostova', 'elena@northstar.example', 'North America', 'Enterprise', '2025-01-14'],
    [2, 'Marcus Vance', 'marcus@harbor.example', 'Europe', 'Mid-Market', '2025-02-08'],
    [3, 'Priya Nair', 'priya@solaris.example', 'Asia Pacific', 'Enterprise', '2025-02-19'],
    [4, 'Lucas Meyer', 'lucas@alpine.example', 'Europe', 'SMB', '2025-03-04'],
    [5, 'Sofia Alvarez', 'sofia@andes.example', 'Latin America', 'Mid-Market', '2025-03-22'],
    [6, 'Daniel Kim', 'daniel@pacific.example', 'North America', 'Enterprise', '2025-04-11'],
    [7, 'Amina Diallo', 'amina@sahara.example', 'EMEA', 'SMB', '2025-05-02'],
    [8, 'Hannah Abbott', 'hannah@meadow.example', 'North America', 'Mid-Market', '2025-06-15'],
  ];
  for (const c of customers) {
    db.run('INSERT INTO customers VALUES (?, ?, ?, ?, ?, ?)', c);
  }

  const products = [
    [101, 'Atlas Sensor Hub', 'Hardware', 249.0, 120],
    [102, 'Vector Telemetry Suite', 'Software', 499.0, 999],
    [103, 'Edge Gateway Mini', 'Hardware', 179.0, 85],
    [104, 'Pulse Analytics Pro', 'Software', 899.0, 999],
    [105, 'Thermal Probe Kit', 'Accessories', 79.0, 310],
  ];
  for (const p of products) {
    db.run('INSERT INTO products VALUES (?, ?, ?, ?, ?)', p);
  }

  const orders = [
    [1001, 1, '2026-01-12', 'completed', 2495.0],
    [1002, 2, '2026-01-25', 'completed', 1147.0],
    [1003, 3, '2026-02-09', 'completed', 3596.0],
    [1004, 1, '2026-02-18', 'completed', 1798.0],
    [1005, 4, '2026-03-03', 'completed', 428.0],
    [1006, 5, '2026-03-19', 'completed', 1497.0],
    [1007, 6, '2026-04-06', 'completed', 4495.0],
    [1008, 3, '2026-04-21', 'completed', 1996.0],
    [1009, 7, '2026-05-11', 'pending', 575.0],
    [1010, 8, '2026-05-28', 'completed', 2697.0],
    [1011, 6, '2026-06-14', 'completed', 3145.0],
    [1012, 2, '2026-06-29', 'completed', 899.0],
  ];
  for (const o of orders) {
    db.run('INSERT INTO orders VALUES (?, ?, ?, ?, ?)', o);
  }

  const items = [
    [1, 1001, 104, 2, 1798.0],
    [2, 1001, 101, 2, 498.0],
    [3, 1001, 105, 2, 158.0],
    [4, 1002, 102, 2, 998.0],
    [5, 1002, 105, 1, 79.0],
    [6, 1003, 104, 4, 3596.0],
    [7, 1004, 104, 2, 1798.0],
    [8, 1005, 103, 2, 358.0],
    [9, 1006, 102, 3, 1497.0],
    [10, 1007, 104, 5, 4495.0],
    [11, 1008, 102, 4, 1996.0],
    [12, 1009, 101, 2, 498.0],
    [13, 1010, 104, 3, 2697.0],
    [14, 1011, 104, 3, 2697.0],
    [15, 1011, 101, 1, 249.0],
    [16, 1012, 104, 1, 899.0],
  ];
  for (const it of items) {
    db.run('INSERT INTO order_items VALUES (?, ?, ?, ?, ?)', it);
  }

  fs.writeFileSync(DEMO_DB_FILE, Buffer.from(db.export()));
  db.close();
  return DEMO_DB_FILE;
}
