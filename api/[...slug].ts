import type { Request, Response } from 'express';
import appHandler from '../server/app.ts';

// Vercel routes every /api/* request here (file-based routing: api/[...slug]).
// server/app.ts exports the shared Express app used by both Vercel and the
// local dev server (server.ts).
export default function handler(req: Request, res: Response): Promise<void> {
  return appHandler(req, res);
}

export const config = {
  maxDuration: 60,
};
