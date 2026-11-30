// Run with node --import tsx. Uses a temporary store and allows only loopback HTTP.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';

const dir = await mkdtemp(path.join(tmpdir(), 'datamind-offline-doc-'));
process.env.DATAMIND_DATA_DIR = dir;
process.env.GEMINI_API_KEY = '';
process.env.MONGODB_URI = '';
process.env.PYTHON_AI_SERVICE_URL = '';
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, ...args) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw Error('Outbound networking disabled in this test.');
  return nativeFetch(input, ...args);
};
const { initStore, queryOne, executeSql } = await import('../server/db/store.ts');
const { createApiRouter } = await import('../server/routes/api.ts');
const { lastProvider } = await import('../server/providers/providerGateway.ts');
const { getNlpReadiness } = await import('../server/providers/documentModels.ts');
const { getLlmReadiness } = await import('../server/providers/localLlmProvider.ts');
await initStore();
const app = express();
app.use(express.json());
app.use('/api', createApiRouter());
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  assert.deepEqual(
    await getNlpReadiness(),
    { embedding: true, translation: true },
    'Provision both pinned NLP models first.',
  );
  console.log('Local language model', await getLlmReadiness());
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  let cookie = '';
  async function call(endpoint, body) {
    const headers = { Cookie: cookie };
    const opts = { method: 'POST', headers };
    if (body instanceof FormData) opts.body = body;
    else {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const response = await fetch(base + endpoint, opts);
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    const result = await response.json();
    assert.ok(response.ok, 'HTTP ' + response.status + ' ' + JSON.stringify(result));
    return result;
  }
  await call('/auth/register', {
    name: 'Synthetic Analyst',
    email: 'fixture@example.invalid',
    password: 'test-only-pass',
  });
  const text =
    'The facilities team insulated the boiler pipes in April. Energy use fell by 12 percent.\fThe depot shipped 317 crates to Citrine and 53 crates to Violet. The next shipment is on Monday.';
  const form = new FormData();
  form.set('file', new Blob([text], { type: 'text/plain' }), 'Synthetic.txt');
  const doc = (await call('/documents/upload', form)).document;
  assert.equal(doc.pageCount, 2);
  assert.equal(doc.hasVectorEmbeddings, true);
  const saved = queryOne('SELECT chunks_json FROM documents WHERE id=?', [doc.id]);
  const index = JSON.parse(saved.chunks_json);
  assert.equal(index[0].embeddings[0].space.provider, 'minilm');
  // Simulate a pre-metadata document carrying a different vector space of exactly the same width.
  executeSql('UPDATE documents SET chunks_json=? WHERE id=?', [
    JSON.stringify(index.map(({ embeddings, ...c }) => ({ ...c, embedding: Array(384).fill(0.123) }))),
    doc.id,
  ]);
  const action = async (name, cap, body) => {
    const start = performance.now();
    const r = await call('/documents/' + doc.id + '/' + name, body);
    console.log(cap, lastProvider(cap), Math.round(performance.now() - start) + 'ms');
    return r;
  };
  const qa = await action('ask', 'documentQA', {
    question: 'How many crates did the depot ship to Citrine?',
  });
  assert.equal(qa.grounded, true);
  assert.ok(qa.citations.some((c) => c.pageEstimate === 2 && c.highlightPassage.includes('317')));
  const upgraded = JSON.parse(
    queryOne('SELECT chunks_json FROM documents WHERE id=?', [doc.id]).chunks_json,
  );
  assert.equal(upgraded[0].embeddings[0].space.provider, 'minilm');
  assert.equal(upgraded[0].embedding, undefined);
  const empty = await action('ask', 'documentQA', {
    question: 'Who was the chief executive of the space agency?',
  });
  assert.equal(empty.grounded, false);
  assert.deepEqual(empty.citations, []);
  const summary = await action('summarize', 'summary', {});
  assert.ok(summary.summary.length > 20);
  const study = await action('questions', 'study', {});
  assert.ok(study.items.length > 0 && study.items.every((i) => text.includes(i.suggestedAnswer)));
  const explanation = await action('explain', 'explanation', {
    selectedText: 'Energy use fell by 12 percent.',
  });
  assert.ok(explanation.explanation.trim());
  for (const [lang, match] of [
    ['Hindi', /सोमवार/u],
    ['Japanese', /月曜/u],
  ]) {
    const r = await action('translate', 'translation', {
      sourceLanguage: 'English',
      targetLanguage: lang,
      text: 'The next shipment is on Monday.',
    });
    assert.match(r.translation, match);
    assert.equal(lastProvider('translation'), 'm2m100');
  }
  await call('/auth/register', {
    name: 'Second Analyst',
    email: 'second@example.invalid',
    password: 'test-only-pass',
  });
  const denied = await fetch(base + '/documents/' + doc.id + '/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ question: 'Citrine?' }),
  });
  assert.equal(denied.status, 404);
  console.log(
    'Verified no-key HTTP document workflows, semantic migration, cited abstention and local translation.',
  );
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
