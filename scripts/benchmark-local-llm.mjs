// Fixed synthetic fixtures. Each check scores an actual generated answer.
import { performance } from 'node:perf_hooks';
import { readFile } from 'node:fs/promises';
const model =
  process.argv[2] ||
  JSON.parse(await readFile(new URL('../models/llm.json', import.meta.url), 'utf8')).model;
const base = 'http://127.0.0.1:11434';
const fixtures = [
  [
    'route',
    'Choose the task label for "plot revenue by month". Output one of chart, cleaning, sql.',
    (s) => s.trim().toLowerCase() === 'chart',
  ],
  [
    'extraction',
    'Source: The delivery left Bristol on May 3 and arrived in Leeds on May 4. Which city did it arrive in? Answer only with the city.',
    (s) => /^Leeds[.!]?$/i.test(s.trim()),
  ],
  [
    'sql',
    'SQLite table sales(region TEXT, revenue REAL). Return only JSON with a sql field. Sum revenue by region.',
    (s) => {
      try {
        const q = JSON.parse(s).sql;
        return (
          /^\s*select\b/i.test(q) && /sum\s*\(\s*revenue\s*\)/i.test(q) && /group by\s+region/i.test(q)
        );
      } catch {
        return false;
      }
    },
  ],
];
for (const [test, prompt, score] of fixtures) {
  const start = performance.now();
  const res = await fetch(base + '/api/chat', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      stream: false,
      ...(model.startsWith('qwen3:') ? { think: false } : {}),
      format:
        test === 'sql'
          ? { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] }
          : undefined,
      keep_alive: '3m',
      options: { temperature: 0, num_predict: 180, num_ctx: 4096 },
    }),
  });
  if (!res.ok) throw new Error('Benchmark inference failed ' + res.status);
  const out = await res.json();
  const ps = await (await fetch(base + '/api/ps')).json();
  const loaded = ps.models.find((m) => m.name === model);
  console.log(
    JSON.stringify({
      model,
      test,
      passed: score(out.message.content),
      ms: Math.round(performance.now() - start),
      loadMs: Math.round(out.load_duration / 1e6),
      modelMiB: Math.round((loaded?.size ?? 0) / 1048576),
      outputTokens: out.eval_count,
    }),
  );
}
