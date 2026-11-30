import {
  spawn,
  execFile,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Modality } from '@google/genai';
import {
  getLiveGeminiClient,
  GEMINI_LIVE_TRANSCRIBE_MODEL,
  isGeminiConfigured,
} from '../lib/gemini.ts';
import {
  getMediaReadiness,
  sherpaModel,
  sherpaPython,
  whisperBin,
  whisperModel,
} from './mediaReadiness.ts';
import { runCapability, type ProviderCandidate } from './providerGateway.ts';

const execute = promisify(execFile);
export interface SpeechResult {
  text: string;
  provider: 'gemini' | 'sherpa' | 'whisper';
}
type Events = { audio: (b: Buffer) => void; end: () => void };
export class AudioWindow {
  chunks: Buffer[] = [];
  bytes = 0;
  filePosition = 0;
  quiet = 0;
  voiced = false;
  ended = false;
  private listener?: Events;
  add(b: Buffer) {
    this.chunks.push(b);
    this.bytes += b.length;
    let power = 0;
    for (let i = 0; i < b.length; i += 2)
      power += (b.readInt16LE(i) / 32768) ** 2;
    const speaking = power / (b.length / 2) > 0.000015;
    this.voiced ||= speaking;
    this.quiet = speaking ? 0 : this.quiet + b.length;
    this.listener?.audio(b);
  }
  end() {
    if (!this.ended) {
      this.ended = true;
      this.listener?.end();
    }
  }
  listen(events: Events) {
    this.listener = events;
    for (const b of this.chunks) events.audio(b);
    if (this.ended) events.end();
    return () => {
      if (this.listener === events) this.listener = undefined;
    };
  }
}
function wav(data: Buffer) {
  const h = Buffer.alloc(44);
  h.write('RIFF');
  h.writeUInt32LE(data.length + 36, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
async function waitForEnd(window: AudioWindow, signal: AbortSignal) {
  if (window.ended) return;
  await new Promise<void>((resolve, reject) => {
    const abort = () => {
      off();
      reject(signal.reason);
    };
    const off = window.listen({
      audio() {},
      end() {
        signal.removeEventListener('abort', abort);
        off();
        resolve();
      },
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
async function whisper(
  window: AudioWindow,
  signal: AbortSignal,
): Promise<SpeechResult> {
  await waitForEnd(window, signal);
  signal.throwIfAborted();
  if (!window.voiced) return { text: '', provider: 'whisper' };
  const dir = await mkdtemp(path.join(os.tmpdir(), 'datamind-speech-'));
  try {
    const file = path.join(dir, 'speech.wav'),
      out = path.join(dir, 'transcript');
    await writeFile(file, wav(Buffer.concat(window.chunks)), { mode: 0o600 });
    await execute(
      whisperBin(),
      [
        '-m',
        whisperModel(),
        '-l',
        process.env.WHISPER_LANGUAGE || 'en',
        '-f',
        file,
        '-otxt',
        '-of',
        out,
        '-nt',
        '-np',
        '-ng',
        '-t',
        '2',
      ],
      { signal, timeout: 45000, maxBuffer: 65536 },
    );
    return {
      text: (await readFile(out + '.txt', 'utf8')).trim(),
      provider: 'whisper',
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
type RecognizerReply = {
  id: string;
  text?: string;
  end?: boolean;
  error?: boolean;
};
let worker: ChildProcessWithoutNullStreams | undefined;
const subscribers = new Map<string, (m: RecognizerReply) => void>();
let idle: NodeJS.Timeout | undefined;
function sherpaWorker() {
  clearTimeout(idle);
  if (worker) return worker;
  const child = spawn(
    sherpaPython(),
    [
      '-I',
      fileURLToPath(
        new URL('../../python_service/media_sherpa.py', import.meta.url),
      ),
      sherpaModel(),
    ],
    { stdio: 'pipe' },
  );
  worker = child;
  child.stderr.resume();
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const m = JSON.parse(line);
      subscribers.get(m.id)?.(m);
    } catch {}
  });
  const died = () => {
    if (worker !== child) return;
    worker = undefined;
    for (const [id, notify] of subscribers) notify({ id, error: true });
  };
  child.once('error', died);
  child.once('exit', died);
  child.stdin.on('error', died);
  return child;
}
function sherpa(
  window: AudioWindow,
  signal: AbortSignal,
  interim: (s: string) => void,
): Promise<SpeechResult> {
  return new Promise((resolve, reject) => {
    const id = randomUUID(),
      child = sherpaWorker();
    const send = (msg: object) => {
      if (!child.stdin.destroyed)
        child.stdin.write(JSON.stringify({ id, ...msg }) + '\n');
    };
    let detach = () => {};
    function finish(err?: Error, text = '') {
      detach();
      signal.removeEventListener('abort', abort);
      subscribers.delete(id);
      if (!subscribers.size)
        idle = setTimeout(() => {
          if (!subscribers.size && worker === child) child.kill();
        }, 90000).unref();
      if (err) reject(err);
      else resolve({ text, provider: 'sherpa' });
    }
    const abort = () => {
      send({ cancel: true });
      finish(new Error('Speech processing stopped.'));
    };
    subscribers.set(id, (m) => {
      if (m.error) finish(new Error('Local speech recognizer unavailable.'));
      else if (m.end) finish(undefined, m.text || '');
      else if (m.text) interim(m.text);
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
      return;
    }
    detach = window.listen({
      audio: (b) => send({ audio: b.toString('base64') }),
      end: () => send({ end: true }),
    });
  });
}
function geminiSpeech(
  window: AudioWindow,
  signal: AbortSignal,
  interim: (s: string) => void,
): Promise<SpeechResult> {
  return new Promise((resolve, reject) => {
    let session:
      | Awaited<
          ReturnType<ReturnType<typeof getLiveGeminiClient>['live']['connect']>
        >
      | undefined;
    let done = false,
      setup = false,
      attached = false,
      endSent = false,
      text = '',
      lastInterim = '',
      timer: NodeJS.Timeout | undefined;
    let detach = () => {};
    const handshake = setTimeout(
      () => finish(new Error('Speech provider handshake timed out.')),
      6000,
    );
    function finish(error?: unknown) {
      if (done) return;
      done = true;
      clearTimeout(handshake);
      clearTimeout(timer);
      detach();
      signal.removeEventListener('abort', abort);
      session?.close();
      if (error) reject(error);
      else resolve({ text: text.trim(), provider: 'gemini' });
    }
    const abort = () => finish(signal.reason || new Error('Aborted'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
      return;
    }
    function attach() {
      if (!setup || !session || done || attached) return;
      attached = true;
      clearTimeout(handshake);
      detach = window.listen({
        audio: (b) => {
          try {
            session!.sendRealtimeInput({
              audio: {
                data: b.toString('base64'),
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } catch (err) {
            finish(err);
          }
        },
        end: () => {
          try {
            endSent = true;
            session!.sendRealtimeInput({ audioStreamEnd: true });
            timer = setTimeout(
              () =>
                finish(
                  text.trim() || !window.voiced
                    ? undefined
                    : new Error('No final transcription received.'),
                ),
              4000,
            );
          } catch (err) {
            finish(err);
          }
        },
      });
    }
    getLiveGeminiClient()
      .live.connect({
        model: GEMINI_LIVE_TRANSCRIBE_MODEL,
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: { languageCodes: [] },
        },
        callbacks: {
          onmessage: (m) => {
            if (done) return;
            if (m.setupComplete) {
              setup = true;
              attach();
            }
            const c = m.serverContent;
            if (c?.interimInputTranscription?.text) {
              lastInterim = c.interimInputTranscription.text;
              interim((text + ' ' + lastInterim).trim());
            }
            if (c?.inputTranscription?.text) {
              text += c.inputTranscription.text;
              interim(text.trim());
            }
            if (endSent && c?.turnComplete && text.trim()) finish();
          },
          onerror: (e) => finish(e),
          onclose: (e) => {
            if (!done)
              finish(
                endSent && text.trim() && e.code === 1000
                  ? undefined
                  : new Error('Live service disconnected (' + e.code + ').'),
              );
          },
        },
      })
      .then((s) => {
        session = s;
        if (done) s.close();
        else attach();
      })
      .catch(finish);
  });
}
export async function transcribeWindow(
  window: AudioWindow,
  mode: 'file' | 'mic',
  interim: (text: string, provider: string) => void,
  signal: AbortSignal,
): Promise<SpeechResult> {
  const ready = await getMediaReadiness();
  function candidate(
    id: SpeechResult['provider'],
    available: () => boolean,
    run: (s: AbortSignal, update: (t: string) => void) => Promise<SpeechResult>,
  ): ProviderCandidate<SpeechResult> {
    return {
      id,
      available,
      timeoutMs: 55000,
      run: (s) => {
        interim('', id);
        return run(s, (t) => {
          if (!s.aborted) interim(t, id);
        });
      },
      validate: (r) => {
        if (typeof r.text !== 'string' || r.text.length > 8000)
          throw new Error('Invalid transcription.');
        return r;
      },
    };
  }
  const online = candidate('gemini', isGeminiConfigured, (s, cb) =>
    geminiSpeech(window, s, cb),
  );
  const live = candidate(
    'sherpa',
    () => ready.sherpa,
    (s, cb) => sherpa(window, s, cb),
  );
  const batch = candidate(
    'whisper',
    () => ready.whisper,
    (s) => whisper(window, s),
  );
  return runCapability(
    mode === 'file' ? 'transcription' : 'streaming',
    mode === 'file' ? [online, batch, live] : [online, live, batch],
    { signal },
  );
}
