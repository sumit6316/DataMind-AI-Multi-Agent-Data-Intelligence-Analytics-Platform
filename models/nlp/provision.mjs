import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const manifest = JSON.parse(await readFile(new URL('./manifest.json', import.meta.url), 'utf8'));
const weights = process.env.DATAMIND_NLP_MODELS || fileURLToPath(new URL('./weights/', import.meta.url));
const requested = process.argv.slice(2);
if (requested.some((key) => !Object.hasOwn(manifest, key)))
  throw Error('Choose embedding and/or translation.');

async function valid(file, entry) {
  if ((await stat(file).catch(() => null))?.size !== entry.bytes) return false;
  const digest = createHash(entry.sha256 ? 'sha256' : 'sha1');
  if (entry.gitBlob) digest.update('blob ' + entry.bytes + '\0');
  for await (const buffer of createReadStream(file)) digest.update(buffer);
  return digest.digest('hex') === (entry.sha256 || entry.gitBlob);
}
// Some model hosts interrupt long downloads. Verify each range and retry only that range.
async function download(url, tmp, size) {
  const segmentSize = 8 * 1024 * 1024;
  if (size <= segmentSize) {
    const r = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    if (!r.ok || !r.body) throw Error('Download HTTP ' + r.status);
    await pipeline(r.body, createWriteStream(tmp, { flags: 'wx' }));
    return;
  }
  const handle = await open(tmp, 'wx');
  let next = 0;
  async function worker() {
    while (next < size) {
      const start = next;
      next += segmentSize;
      const end = Math.min(size, next) - 1;
      const urlWithRange = url + '?download=true&part=' + start;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(urlWithRange, {
            headers: { Range: 'bytes=' + start + '-' + end },
            signal: AbortSignal.timeout(120_000),
          });
          if (
            r.status !== 206 ||
            r.headers.get('content-range') !== 'bytes ' + start + '-' + end + '/' + size
          ) {
            await r.body?.cancel();
            throw Error(
              'The model host did not return the requested byte range (HTTP ' + r.status + ').',
            );
          }
          const data = Buffer.from(await r.arrayBuffer());
          if (data.length !== end - start + 1) throw Error('Incomplete model download segment.');
          let written = 0;
          while (written < data.length) {
            const part = await handle.write(data, written, data.length - written, start + written);
            if (!part.bytesWritten) throw Error('Unable to write model weights.');
            written += part.bytesWritten;
          }
          break;
        } catch (error) {
          if (attempt === 2) throw error;
          await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
        }
      }
    }
  }
  try {
    const results = await Promise.allSettled(Array.from({ length: 4 }, worker));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  } finally {
    await handle.close();
  }
}
for (const capability of requested.length ? requested : Object.keys(manifest)) {
  const { model, revision, files } = manifest[capability];
  const base = path.join(weights, model, revision);
  for (const [filename, entry] of Object.entries(files)) {
    const file = path.join(base, filename);
    if (await valid(file, entry)) continue;
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = file + '.' + randomUUID() + '.part';
    console.log('Provisioning', model, filename, entry.bytes, 'bytes');
    try {
      await download(
        'https://huggingface.co/' + model + '/resolve/' + revision + '/' + filename,
        tmp,
        entry.bytes,
      );
      if (!(await valid(tmp, entry))) throw Error('Model checksum mismatch: ' + filename);
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  console.log('Verified', model, revision);
}
