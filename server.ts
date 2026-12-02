import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createApiApp } from './src/server/app.ts';
import { getDb } from './src/server/db.ts';
import { realtimeHub } from './src/server/realtime.ts';

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const app = createApiApp();
  const server = http.createServer(app);

  // Attach real-time WebSocket signaling & notification hub
  realtimeHub.attach(server, () => getDb());

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Parental Control System server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
