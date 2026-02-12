import express from 'express';
import { CONFIG } from '../config';

export function createHttpServer(): express.Application {
  const app = express();

  app.use(express.static(CONFIG.publicDir));
  app.use(express.json());

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: Date.now() });
  });

  return app;
}
