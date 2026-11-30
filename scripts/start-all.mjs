import 'dotenv/config';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { ollamaConfig } from '../server/providers/localLlmProvider.ts';

const children = new Set();
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));

async function startService({ name, endpoint, ready, command, args, env = process.env }) {
  async function isReady() {
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000), redirect: 'error' });
      return response.ok && ready(await response.json());
    } catch {
      return false;
    }
  }
  if (await isReady()) {
    console.log(name + ' is already running.');
    return;
  }
  if (stopping) return;
  console.log('Starting ' + name + '…');
  const child = spawn(command, args, { env, stdio: 'inherit' });
  children.add(child);
  child.once('error', (error) => {
    children.delete(child);
    console.error('Could not start ' + name + ': ' + error.message);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(name + ' stopped (' + (signal ?? code) + ').');
      stop(code ?? 1);
    }
  });
  const deadline = Date.now() + 60_000;
  while (!stopping && Date.now() < deadline) {
    if (await isReady()) return;
    await delay(250);
  }
  if (!stopping) throw new Error(name + ' did not become ready within 60 seconds.');
}

try {
  const { base } = ollamaConfig();
  const host = process.env.HOST || '127.0.0.1';
  const address = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const url =
    'http://' +
    (address.includes(':') ? '[' + address + ']' : address) +
    ':' +
    (process.env.PORT || 3000);
  await startService({
    name: 'Ollama',
    endpoint: base + '/api/version',
    ready: (value) => typeof value?.version === 'string',
    command: 'ollama',
    args: ['serve'],
    env: {
      OLLAMA_NO_CLOUD: '1',
      OLLAMA_NUM_PARALLEL: '1',
      OLLAMA_MAX_LOADED_MODELS: '1',
      ...process.env,
      OLLAMA_HOST: base,
    },
  });
  if (!stopping) {
    await startService({
      name: 'DataMind',
      endpoint: url + '/api/health',
      ready: (value) => value?.status === 'ok' && Array.isArray(value.ai?.capabilities),
      command: process.execPath,
      args: ['--import', 'tsx', 'server.ts'],
    });
  }
  if (!stopping) console.log('DataMind is ready at ' + url);
} catch (error) {
  console.error(error.message);
  stop(1);
}
