import type { Server as HttpServer } from 'http';
import { URL } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import {
  AudioWindow,
  transcribeWindow,
} from './providers/transcriptionProvider.ts';
import { readSessionCookie } from './auth.ts';
import { queryOne } from './db/store.ts';
export function attachLiveTranscribeServer(httpServer: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024 });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (reqUrl.pathname !== '/api/live-transcribe') {
        return;
      }

      if (
        !req.headers.origin ||
        new URL(req.headers.origin).host !== req.headers.host
      ) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      const token = readSessionCookie(req.headers.cookie);
      const sessionRow = token
        ? queryOne<{ token: string; user_id: string; expires_at: string }>(
            'SELECT token, user_id, expires_at FROM sessions WHERE token = ?',
            [token],
          )
        : null;

      if (
        !sessionRow ||
        new Date(sessionRow.expires_at).getTime() < Date.now()
      ) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (client, req) => {
    const mode =
      new URL(req.url || '/', 'http://localhost').searchParams.get('mode') ===
      'file'
        ? 'file'
        : 'mic';
    const sessionId = randomUUID(),
      controller = new AbortController();
    let current: AudioWindow | undefined,
      queuedBytes = 0,
      index = 0,
      ended = false;
    let processing = Promise.resolve();
    const send = (data: object) => {
      if (client.readyState === client.OPEN) client.send(JSON.stringify(data));
    };
    function fail(message: string) {
      send({ error: message });
      controller.abort();
      client.close();
    }
    function nextWindow() {
      const window = new AudioWindow(),
        segmentId = sessionId + '.' + ++index;
      processing = processing.then(async () => {
        if (controller.signal.aborted) return;
        try {
          const result = await transcribeWindow(
            window,
            mode,
            (interimTranscript, provider) =>
              send({ interimTranscript, provider, segmentId }),
            controller.signal,
          );
          send({
            transcript: result.text.trim(),
            segmentId,
            provider: result.provider,
            committed: true,
            filePosition: mode === 'file' ? window.filePosition : undefined,
          });
        } catch {
          if (!controller.signal.aborted)
            fail(
              'The available speech engines could not transcribe this segment. Earlier final text is preserved. Check local model readiness and reconnect.',
            );
        } finally {
          queuedBytes -= window.bytes;
        }
      });
      return window;
    }
    send({ status: 'connected' });
    const timer = setTimeout(
      () =>
        fail(
          'The speech session reached its time limit. Reconnect to continue.',
        ),
      30 * 60 * 1000,
    );
    client.once('close', () => {
      clearTimeout(timer);
      controller.abort();
      current?.end();
    });
    client.on('error', () => controller.abort());
    client.on('message', (raw) => {
      if (ended || controller.signal.aborted) return;
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.end) {
          ended = true;
          current?.end();
          current = undefined;
          void processing.then(() => {
            if (!controller.signal.aborted) {
              send({ status: 'finished' });
              client.close();
            }
          });
          return;
        }
        if (
          typeof msg.audio !== 'string' ||
          !msg.audio.length ||
          msg.audio.length > 87500 ||
          !/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
            msg.audio,
          )
        )
          throw new Error('audio');
        const b = Buffer.from(msg.audio, 'base64');
        if (!b.length || b.length % 2 || b.length > 65536)
          throw new Error('audio');
        queuedBytes += b.length;
        if (queuedBytes > 16000 * 2 * 45) {
          fail(
            'Transcription cannot keep up with incoming audio. Earlier final text is preserved.',
          );
          return;
        }
        current ??= nextWindow();
        current.add(b);
        if (
          mode === 'file' &&
          Number.isFinite(msg.position) &&
          msg.position >= 0
        )
          current.filePosition = msg.position;
        if (
          current.bytes >= 16000 * 2 * 12 ||
          (current.bytes >= 16000 * 2 * 2 && current.quiet >= 16000 * 1.2)
        ) {
          current.end();
          current = undefined;
        }
      } catch {
        fail('Invalid audio frame. Send mono 16 kHz PCM.');
      }
    });
  });
}
