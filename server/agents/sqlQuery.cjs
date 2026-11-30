// Queries run in a disposable process so a slow statement can be interrupted.
const fs = require('node:fs');
const initSqlJs = require('sql.js');

process.once('message', async ({ path, sql, limit }) => {
  let db;
  try {
    const SQL = await initSqlJs();
    db = new SQL.Database(fs.readFileSync(path));
    db.run('PRAGMA query_only = ON');
    db.run('PRAGMA trusted_schema = OFF');
    db.run('PRAGMA hard_heap_limit = 134217728');
    const stmt = db.prepare(sql);
    const columns = stmt.getColumnNames();
    const rows = [];
    let truncated = false;
    let bytes = 0;
    while (stmt.step()) {
      const row = stmt.getAsObject();
      bytes += Buffer.byteLength(JSON.stringify(row));
      if (rows.length >= limit || bytes > 2_000_000) {
        if (!rows.length)
          throw new Error('A result row is too large. Select fewer or shorter fields.');
        truncated = true;
        break;
      }
      rows.push(row);
    }
    stmt.free();
    process.send({ columns, rows, rowCount: rows.length, truncated });
  } catch (error) {
    process.send({ error: error.message });
  } finally {
    db?.close();
    process.disconnect();
  }
});
