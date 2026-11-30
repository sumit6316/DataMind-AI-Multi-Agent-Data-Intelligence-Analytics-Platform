// Uses a fresh temporary SQLite workspace. All provider requests are disabled.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import initSqlJs from 'sql.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = await mkdtemp(path.join(tmpdir(), 'datamind-flow-'));
let child, base, cookie;
async function start() {
  child = spawn(
    process.execPath,
    ['--import', 'tsx', 'server.ts', '--production'],
    {
      cwd: root,
      env: {
        ...process.env,
        PORT: '0',
        HOST: '127.0.0.1',
        DATAMIND_DATA_DIR: directory,
        GEMINI_API_KEY: '',
        DATAMIND_OLLAMA_DISABLED: '1',
        MONGODB_URI: '',
        PYTHON_AI_SERVICE_URL: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  base = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Server did not start')),
      15000,
    );
    child.stdout.on('data', (data) => {
      const url = String(data).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) {
        clearTimeout(timer);
        resolve(url + '/api');
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error('Server exited ' + code));
    });
    child.stderr.on('data', (data) => process.stderr.write(data));
  });
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, 'exit');
    child.kill();
    await closed;
  }
}
async function request(url, { method = 'GET', body, expected = 200 } = {}) {
  const form = body instanceof FormData;
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(!form && body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: form ? body : JSON.stringify(body),
  });
  const result = res.headers.get('content-type')?.includes('application/json')
    ? await res.json()
    : await res.text();
  assert.equal(res.status, expected, url + ' ' + (result?.error || ''));
  if (res.headers.has('set-cookie'))
    cookie = res.headers.get('set-cookie').split(';')[0];
  return result;
}
const upload = (text, name = 'Iris.csv', expected = 201) => {
  const form = new FormData();
  form.append('file', new Blob([text]), name);
  return request('/datasets/upload', { method: 'POST', body: form, expected });
};
const post = (url, body, expected) =>
  request(url, { method: 'POST', body, expected });
try {
  await start();
  const credentials = {
    email: 'analyst@example.test',
    name: 'Fixture analyst',
    password: 'fixture-only-password',
  };
  await post('/auth/register', credentials, 201);
  assert.equal((await request('/auth/me')).user.name, credentials.name);
  const csv =
    'Id,group,amount,note\r\n001, A ,10,"one, two"\r\n001, A ,10,"one, two"\r\n002,B,,"said ""hello"""\r\n003,A,11,n/a\r\n004,B,12,1x\r\n005,A,13,abc\r\n006,A,9999,flag';
  const { dataset } = await upload(csv),
    { dataset: other } = await upload(csv);
  assert.notEqual(dataset.id, other.id);
  assert.equal(dataset.profile.duplicateRowCount, 1);
  assert.equal(dataset.profile.columns[0].inferredType, 'identifier');
  assert(
    dataset.profile.columns.find((c) => c.name === 'amount').outlierCount > 0,
  );
  await post(
    '/visualizations/build',
    {
      datasetId: dataset.id,
      useCleaned: true,
      config: { chartType: 'bar', xAxis: 'group', aggregation: 'count' },
    },
    404,
  );
  await upload('a,b\n1,2,3', 'bad.csv', 400);
  await upload('a,b\n', 'empty.csv', 400);
  const url = '/datasets/' + dataset.id;
  const rules = {
    missingStrategy: 'fill_median',
    trimWhitespace: true,
    removeDuplicates: true,
    standardizeTypes: true,
    outlierStrategy: 'none',
  };
  const before = await post(url + '/clean-preview', rules);
  assert.equal(before.afterProfile.rowCount, 6);
  assert.equal((await request(url)).dataset.hasCleaned, false);
  await post(url + '/clean', rules);
  assert.equal(await request(url + '/download?version=original'), csv);
  const exportText = await request(url + '/download?version=cleaned');
  const rows = Papa.parse(exportText, {
    header: true,
    skipEmptyLines: true,
  }).data;
  assert.equal(rows.length, 6);
  assert.equal(rows[0].Id, '001');
  assert.equal(rows[0].group, 'A');
  assert.equal(rows[0].note, 'one, two');
  assert.equal(rows[1].note, 'said "hello"');
  assert(rows[1].amount);
  const {dataset: namedCleaned} = await upload(csv,'cleaned.csv');
  const reservedUrl='/datasets/'+namedCleaned.id;
  await post(reservedUrl+'/clean',rules);
  assert.equal(await request(reservedUrl+'/download?version=original'),csv);
  assert.equal(await request(reservedUrl+'/download?version=cleaned'),exportText);
  const reimported = (await upload(exportText, 'roundtrip.csv')).dataset;
  assert.deepEqual(reimported.preview, rows);
  for (const chartType of [
    'bar',
    'line',
    'pie',
    'scatter',
    'histogram',
    'boxplot',
  ]) {
    const isNumericX = ['scatter', 'histogram'].includes(chartType);
    const { output } = await post('/visualizations/build', {
      datasetId: dataset.id,
      useCleaned: true,
      config: {
        chartType,
        xAxis: isNumericX ? 'amount' : 'group',
        yAxis: 'amount',
        aggregation: ['scatter', 'histogram', 'boxplot'].includes(chartType)
          ? 'none'
          : 'sum',
        bins: 4,
      },
    });
    assert(output.data.length > 0, chartType);
  }
  const { connection } = await post(
    '/sql/connections/from-dataset',
    { datasetId: dataset.id, version: 'cleaned', tableName: 'measurements' },
    201,
  );
  const query = (sql) => ({ connectionId: connection.id, sql });
  const unavailableSql=await post('/sql/generate',{connectionId:connection.id,question:'average unknown_column'},503);
  assert.match(unavailableSql.error,/numeric column/i);
  await post('/sql/review',query('SELECT unknown_column FROM measurements'),400);
  const unavailableChart=await post('/visualizations/prompt',{datasetId:dataset.id,instruction:'histogram of nonexistent_column'},503);
  assert.match(unavailableChart.error,/column|field|measure/i);
  const unavailableChat=await post('/chat/send',{datasetId:dataset.id,message:'clean'},503);
  assert.match(unavailableChat.error,/cleaning operation/i);
  const proposed = await post('/sql/generate',{connectionId:connection.id,question:'print all id'});
  assert.equal(proposed.isValidReadOnly,true);
  assert.deepEqual((await post('/sql/execute',query(proposed.sql))).result.rows.map(row=>row.Id),rows.map(row=>row.Id));
  assert.equal((await post('/sql/review',query(proposed.sql))).target,'sqlite');
  assert.equal((await post(url+'/recommend',{})).recommendedOptions.removeDuplicates,true);
  const suggestedChart=await post('/visualizations/prompt',{datasetId:dataset.id,useCleaned:true,instruction:'bar chart of count by group'});
  assert.equal(suggestedChart.output.rowCountUsed,6);
  const conversation=await post('/chat/send',{datasetId:dataset.id,version:'cleaned',message:'Interpret amount statistics'});
  assert.equal(conversation.assistantMessage.agentUsed,'profile');
  assert.match(conversation.assistantMessage.content,/6 rows/);
  const { result } = await post(
    '/sql/execute',
    query('SELECT Id, amount FROM measurements ORDER BY Id'),
  );
  assert.equal(result.rows.length, 6);
  assert.equal(result.rows[0].Id, '001');
  await post('/sql/execute', query('DELETE FROM measurements'), 400);
  await post(
    '/sql/execute',
    query('SELECT missing_column FROM measurements'),
    400,
  );
  const tasks = await request('/tasks');
  assert(tasks.tasks.some((t) => t.status === 'failed'));
  assert(tasks.tasks.some((t) => t.status === 'completed'));
  const many =
    'Id,n\n' +
    Array.from({ length: 16000 }, (_, i) => i + ',' + (i % 11)).join('\n');
  assert.equal((await upload(many, 'larger.csv')).dataset.rowCount, 16000);
  await stop();
  // Simulate reopening a portable workspace saved by the original profiler.
  const dbFile = path.join(directory, 'datamind.sqlite');
  const SQL = await initSqlJs();
  const saved = new SQL.Database(await readFile(dbFile));
  const [original, cleaned, source, cleanedSource] = saved.exec(
    'SELECT profile_json, quality_report_json, storage_path, cleaned_storage_path FROM datasets WHERE id=?', [dataset.id],
  )[0].values[0];
  const stale = {...JSON.parse(original), profileRevision:1, totalMissingCells:99};
  const oldReport = JSON.parse(cleaned);
  oldReport.beforeProfile = stale;
  oldReport.afterProfile = {...oldReport.afterProfile, profileRevision:1, rowCount:1000, totalMissingCells:99};
  saved.run('UPDATE datasets SET profile_json=?,quality_report_json=?,storage_path=?,cleaned_storage_path=? WHERE id=?',[
    JSON.stringify(stale),JSON.stringify(oldReport),path.join('/previous-workspace',path.basename(source)),
    path.join('/previous-workspace',path.basename(cleanedSource)),dataset.id,
  ]);
  await writeFile(dbFile,saved.export());saved.close();
  await start();
  const firstOverview = await request('/overview');
  const migrated = firstOverview.datasets.find(d=>d.id===dataset.id);
  assert.equal(migrated.rowCount,6);
  assert.equal(migrated.missingCells,1);
  assert.equal(firstOverview.summary.cachedProfiles,0);
  const reopened = new SQL.Database(await readFile(dbFile));
  const [updatedOriginal,updatedReport,restoredPath] = reopened.exec(
    'SELECT profile_json,quality_report_json,storage_path FROM datasets WHERE id=?',[dataset.id],
  )[0].values[0];
  reopened.close();
  assert.equal(JSON.parse(updatedOriginal).profileRevision,2);
  assert.equal(JSON.parse(updatedReport).afterProfile.profileRevision,2);
  assert.equal(restoredPath,source);
  assert.equal((await request('/datasets')).datasets.find(d=>d.id===dataset.id).profileIsCached,false);
  assert.equal(
    (await request(url)).dataset.qualityReport.afterProfile.rowCount,
    6,
  );
  // Current profile with relocated source and a missing cleaned copy.
  await stop();
  const moved = new SQL.Database(await readFile(dbFile));
  moved.run('UPDATE datasets SET storage_path=?,cleaned_storage_path=? WHERE id=?',[
    path.join('/earlier-location',path.basename(source)),path.join('/earlier-location',path.basename(cleanedSource)),dataset.id,
  ]);
  await writeFile(dbFile,moved.export());moved.close();
  await rename(cleanedSource,path.join(directory,'saved-cleaned.csv'));
  await start();
  const activeOriginal=(await request('/overview')).datasets.find(d=>d.id===dataset.id);
  assert.equal(activeOriginal.isCleaned,false);
  assert.equal(activeOriginal.cleanedUnavailable,true);
  assert.equal(activeOriginal.rowCount,7);
  const unavailable=(await request('/datasets')).datasets.find(d=>d.id===dataset.id);
  assert.equal(unavailable.hasCleaned,false);
  assert.equal(unavailable.cleanedUnavailable,true);
  const detail=(await request(url)).dataset;
  assert.equal(detail.originalPreview.length,7);
  assert.equal(detail.cleanedPreview,null);
  assert.equal(detail.qualityReport,null);
  assert.equal(await request(url+'/download?version=original'),csv);
  assert.equal(await request(url+'/download'),csv);
  await request(url+'/download?version=cleaned',{expected:400});
  await post(url+'/clean',rules);
  assert.equal(await request(url+'/download?version=cleaned'),exportText);
  const originalCookie = cookie;
  await post('/auth/logout', {});
  cookie = originalCookie;
  await request('/auth/me', { expected: 401 });
  cookie = null;
  await post('/auth/demo', {});
  const demoA = await request('/overview');
  await post('/auth/demo', {});
  const demoB = await request('/overview');
  assert(
    !demoB.datasets.some((b) => demoA.datasets.some((a) => a.id === b.id)),
  );
  await request(url, { expected: 404 });
  console.log(
    'Verified CSV validation, same-name uploads, cleaning preview, original and cleaned export, round trip, six charts, SQL, failure history, 16,000 rows, restart persistence, Overview-first legacy profile migration and relocated file recovery, session revocation and demo isolation.',
  );
} finally {
  await stop();
  await rm(directory, { recursive: true, force: true });
}
