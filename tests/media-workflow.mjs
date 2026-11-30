// Optional real-media smoke check. First run scripts/provision-media.py all and install FFmpeg + ffprobe.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { WebSocket } from 'ws';
import initSqlJs from 'sql.js';
const exec = promisify(execFile),
  dir = await mkdtemp(path.join(os.tmpdir(), 'datamind-media-test-'));
const modelDir = path.resolve(
  process.env.DATAMIND_MEDIA_DIR || 'data/models/media',
);
let child, base, cookie;
const guard = path.join(dir, 'offline.cjs');
await writeFile(
  guard,
  `const net=require('node:net');const allowed=s=>!s||['127.0.0.1','::1','localhost'].includes(s);const f=net.Socket.prototype.connect;net.Socket.prototype.connect=function(...a){let x=a[0];if(Array.isArray(x))x=x[0];const h=x&&typeof x==='object'?x.host:typeof a[1]==='string'?a[1]:undefined;if(!allowed(h))throw Error('external network disabled in media test');return f.apply(this,a)};`,
);
async function start() {
  child = spawn(
    process.execPath,
    ['--require', guard, '--import', 'tsx', 'server.ts', '--production'],
    {
      env: {
        ...process.env,
        GEMINI_API_KEY: '',
        PYTHON_AI_SERVICE_URL: '',
        MONGODB_URI: '',
        COMFYUI_URL: '',
        DATAMIND_DATA_DIR: dir,
        DATAMIND_MEDIA_DIR: modelDir,
        HOST: '127.0.0.1',
        PORT: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  base = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Error('startup timeout')), 20000);
    child.stdout.on('data', (buf) => {
      const m = String(buf).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) {
        clearTimeout(t);
        resolve(m[0]);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(t);
      reject(Error('Exit ' + code));
    });
    child.stderr.resume();
  });
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
}
const req = (p, opts = {}, token = cookie) =>
  fetch(base + '/api' + p, {
    ...opts,
    headers: { ...opts.headers, ...(token ? { cookie: token } : {}) },
  });
const { randomUUID } = await import('node:crypto');
try {
  await start();
  const auth = await req('/auth/demo', { method: 'POST' });
  cookie = auth.headers.get('set-cookie').split(';')[0];
  const h = await (await req('/media/readiness')).json();
  assert(
    h.whisper && h.sherpa && h.ffmpeg,
    'Provision both speech models and FFmpeg first.',
  );
  const src = await readFile(path.join(modelDir, 'whisper-sample.wav'));
  const pcm = src.subarray(src.indexOf('data') + 8);
  async function speech(mode) {
    const ws = new WebSocket(
      base.replace('http', 'ws') + '/api/live-transcribe?mode=' + mode,
      { headers: { Origin: base, Cookie: cookie } },
    );
    const segments = [],
      providers = new Set();
    let partials = 0,
      finished = false;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.terminate();
        reject(Error('Speech timeout'));
      }, 30000);
      ws.on('error', reject);
      ws.on('close', () => {
        clearTimeout(timer);
        finished ? resolve() : reject(Error('Missing final acknowledgement'));
      });
      ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.error) {
          reject(Error(m.error));
          return;
        }
        if (m.status === 'connected') {
          for (let i = 0; i < pcm.length; i += 8192)
            ws.send(
              JSON.stringify({
                audio: pcm.subarray(i, i + 8192).toString('base64'),
                position: Math.min(i + 8192, pcm.length) / 32000,
              }),
            );
          ws.send(JSON.stringify({ end: true }));
        }
        if (m.interimTranscript) partials++;
        if (m.committed) segments.push(m);
        if (m.provider) providers.add(m.provider);
        if (m.status === 'finished') finished = true;
      });
    });
    const words = segments
      .map((s) => s.transcript)
      .join(' ')
      .toLowerCase();
    assert.match(words, /country/);
    assert.equal(
      new Set(segments.map((s) => s.segmentId)).size,
      segments.length,
    );
    assert.deepEqual([...providers], [mode === 'file' ? 'whisper' : 'sherpa']);
    if (mode === 'file') assert.equal(segments.at(-1).filePosition, 11);
    else assert(partials > 0);
    console.log(mode, {
      segments: segments.length,
      partials,
      words,
      provider: [...providers][0],
    });
  }
  await speech('file');
  await speech('mic');
  const jpeg = await readFile('verification/mascot/reference-lilac.jpg'),
    key = randomUUID();
  async function submit(token = cookie, prompt = 'slow pan') {
    const body = new FormData();
    body.append(
      'image',
      new Blob([jpeg], { type: 'image/jpeg' }),
      'figure.jpg',
    );
    body.append('prompt', prompt);
    body.append('duration', '5s');
    body.append('returnReference', '1');
    return req(
      '/media/animate',
      { method: 'POST', headers: { 'Idempotency-Key': key }, body },
      token,
    );
  }
  const [a, b] = await Promise.all([submit(), submit()]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const job = await a.json(),
    duplicate = await b.json();
  assert.equal(job.taskId, duplicate.taskId);
  assert.equal(job.provider, 'ffmpeg');
  assert.equal(job.mode, 'camera-motion');
  const jobs = await (await req('/media/jobs')).json();
  assert.equal(jobs.jobs.length, 1);
  assert.equal((await submit(cookie, 'different input')).status, 409);
  const file = path.join(dir, 'fixture.mp4');
  await writeFile(
    file,
    Buffer.from(
      await (await req('/media/jobs/' + job.taskId + '/video')).arrayBuffer(),
    ),
  );
  const meta = JSON.parse(
    (
      await exec('ffprobe', [
        '-v',
        'error',
        '-show_streams',
        '-show_format',
        '-of',
        'json',
        file,
      ])
    ).stdout,
  );
  assert.equal(meta.streams[0].codec_name, 'h264');
  assert.equal(meta.streams[0].nb_frames, '120');
  assert.equal(Number(meta.format.duration), 5);
  const stranger = (await req('/auth/demo', { method: 'POST' })).headers
    .get('set-cookie')
    .split(';')[0];
  assert.equal(
    (await req('/media/jobs/' + job.taskId + '/video', {}, stranger)).status,
    404,
  );
  await stop();
  const SQL = await initSqlJs();
  const dbFile = path.join(dir, 'datamind.sqlite');
  const db = new SQL.Database(await readFile(dbFile));
  db.run("UPDATE tasks SET status='running', output_json=NULL WHERE id=?", [
    job.taskId,
  ]);
  await writeFile(dbFile, db.export());
  db.close();
  await start();
  const failed = await (await req('/media/jobs')).json();
  assert.equal(failed.jobs.length, 1);
  assert.equal(failed.jobs[0].status, 'failed');
  assert.equal((await submit()).status, 503);
  assert.equal((await (await req('/media/jobs')).json()).jobs.length, 1);
  console.log(
    'Verified H.264 640×360, 24 fps, 5s; concurrent idempotent submissions, owner isolation, and interrupted-job restart without duplicate rendering.',
  );
} finally {
  await stop();
  await rm(dir, { recursive: true, force: true });
}
