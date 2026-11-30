import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const modes = process.argv.slice(2);
if (modes.some((m) => !['embedding', 'translation'].includes(m)))
  throw Error('Choose embedding and/or translation.');
const child = fork(fileURLToPath(new URL('./infer.mjs', import.meta.url)), [], {
  execArgv: [],
  stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
});
let id = 0;
function request(job) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(Error('Offline inference timed out'));
    }, 120_000);
    const exit = () => {
      cleanup();
      reject(Error('Offline inference worker exited'));
    };
    const message = (m) => {
      cleanup();
      if (m.error) {
        reject(Error(m.error));
        return;
      }
      console.log(
        job.capability,
        'ms',
        Math.round(performance.now() - start),
        'worker RSS MiB',
        Math.round(m.rssBytes / 2 ** 20),
        'peak MiB',
        Math.round(m.peakRssKiB / 1024),
      );
      resolve(m.value);
    };
    function cleanup() {
      clearTimeout(timer);
      child.off('message', message);
      child.off('exit', exit);
    }
    child.once('message', message);
    child.once('exit', exit);
    child.send({ id: ++id, job });
  });
}
try {
  if (!modes.length || modes.includes('embedding')) {
    const docs = [
      'The server farm consumed less electricity after the upgrade.',
      'Payroll deposits are scheduled for the end of the month.',
      'The fleet needs replacement tires before winter.',
    ];
    const questions = [
      'Has energy use gone down?',
      'When will wages be paid?',
      'Do our vehicles need new wheels?',
    ];
    const stored = await request({ capability: 'embedding', texts: docs }),
      q = await request({ capability: 'embedding', texts: questions });
    for (const [i, query] of q.entries()) {
      assert.equal(query.length, 384);
      const scores = stored.map((vec) => vec.reduce((t, n, j) => t + n * query[j], 0));
      assert.equal(scores.indexOf(Math.max(...scores)), i);
    }
    console.log('Paraphrase retrieval top-1: 3/3 synthetic questions.');
  }
  if (!modes.length || modes.includes('translation')) {
    const checks = {
      es: /lunes/i,
      fr: /lundi/i,
      de: /Montag/i,
      pt: /segunda/i,
      hi: /सोमवार/u,
      ja: /月曜/u,
    };
    for (const [target, expected] of Object.entries(checks)) {
      const output = await request({
        capability: 'translation',
        source: 'en',
        target,
        text: 'The meeting is on Monday.',
      });
      assert.match(output, expected);
      console.log(target, output);
    }
    console.log('Six target languages retained the expected weekday in one fixture each.');
  }
} finally {
  child.kill();
}
