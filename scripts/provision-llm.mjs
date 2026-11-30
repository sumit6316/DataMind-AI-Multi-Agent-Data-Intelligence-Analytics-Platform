import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
const pinned = JSON.parse(await readFile(new URL('../models/llm.json', import.meta.url), 'utf8'));
const origin = 'http://127.0.0.1:11434';
const list = async () => {
  const response = await fetch(origin + '/api/tags', {
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('Could not list installed models.');
  return (await response.json()).models.find((m) => m.name === pinned.model);
};
try {
  let model = await list();
  if (!model) {
    const pull = spawnSync('ollama', ['pull', pinned.model], {
      stdio: 'inherit',
      env: { ...process.env, OLLAMA_HOST: origin },
    });
    if (pull.error || pull.status !== 0) throw new Error('Could not provision the pinned model.');
    model = await list();
  }
  if (model?.digest !== pinned.digest)
    throw new Error(
      'Installed digest differs from models/llm.json. Review the manifest before selecting new weights.',
    );
  console.log(pinned.model + ' verified: ' + model.digest);
} catch (error) {
  console.error(
    error instanceof TypeError
      ? 'Start Ollama on 127.0.0.1:11434 and rerun this command.'
      : error.message,
  );
  process.exitCode = 1;
}
