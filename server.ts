import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { getApp } from './server/app.ts';
import { runRenewalReminderSweep } from './server/sms.ts';

/**
 * Local development / self-hosted entry point.
 *
 * On Vercel the API is served by api/[...slug].ts (which re-exports
 * server/app.ts) and the SPA is served statically from dist/, so this file
 * is never used there.
 */
async function startServer(): Promise<void> {
  const app = await getApp();

  if (process.env.NODE_ENV !== 'production') {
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

  app.listen(3000, '0.0.0.0', () => {
    console.log('Sentinel GuardOps server running on http://localhost:3000');
    void runRenewalReminderSweep(process.env.APP_URL || undefined).catch((err) => {
      console.warn('Initial renewal reminder sweep skipped:', err);
    });
    setInterval(() => {
      void runRenewalReminderSweep(process.env.APP_URL || undefined).catch((err) => {
        console.warn('Periodic renewal reminder sweep failed:', err);
      });
    }, 6 * 60 * 60 * 1000);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Sentinel GuardOps server:', err);
  process.exit(1);
});
