import 'dotenv/config';
import http from 'http';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { initStore } from './server/db/store.ts';
import { createApiRouter } from './server/routes/api.ts';
import { attachLiveTranscribeServer } from './server/liveTranscribe.ts';

async function startServer() {
  await initStore();

  const app = express();
  const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
  const host = process.env.HOST || '127.0.0.1';

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      try { if (new URL(origin).host === req.get('host')) return next(); } catch { /* Reject malformed origins. */ }
      res.status(403).json({error:'Open DataMind on its own origin to make changes.'});
      return;
    }
    next();
  });
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter());

  // Structured JSON error handler for Multer / Express errors
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Server error:', err.message);
      res.status(400).json({ error: err.message || 'Unexpected server error' });
    }
  );

  const httpServer = http.createServer(app);
  if (process.env.NODE_ENV !== 'production' && !process.argv.includes('--production')) {
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  attachLiveTranscribeServer(httpServer);

  httpServer.listen(port, host, () => {
    const address = httpServer.address();
    console.log(`DataMind server running on http://${host}:${typeof address === 'object' && address ? address.port : port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DataMind server:', err);
  process.exit(1);
});
