// src/server/app.ts
// Main Hono application serving protected/public API endpoints and delegating
// frontend routes to Cloudflare Workers Static Assets (Vite SPA).

import { Hono } from 'hono';
import {
  isAuthExemptApiPath,
  isAuthorizedApiRequest,
  isPublicReadOnlyApiRequest,
} from './auth/admin-auth.ts';
import { runWithDatabase, type D1Database } from './db/d1.ts';
import { authRoutes } from './routes/auth.ts';
import { checkRoutes } from './routes/checks.ts';
import { configRoutes } from './routes/config.ts';
import { systemRoutes } from './routes/system.ts';

export interface AssetFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerBindings {
  DB?: D1Database;
  ASSETS?: AssetFetcher;
  ADMIN_PASSWORD?: string;
  CRON_SECRET?: string;
  MAILJET_API_KEY?: string;
  MAILJET_SECRET_KEY?: string;
  MAIL_ORIGIN_ADDRESS?: string;
  BASE_SKI_RESORT_URL?: string;
  BASE_SKI_RESORT_URL_SHOP?: string;
  SKI_RESORT_COOKIE?: string;
  [key: string]: unknown;
}

const ENV_KEYS = [
  'ADMIN_PASSWORD',
  'CRON_SECRET',
  'MAILJET_API_KEY',
  'MAILJET_SECRET_KEY',
  'MAIL_ORIGIN_ADDRESS',
  'BASE_SKI_RESORT_URL',
  'BASE_SKI_RESORT_URL_SHOP',
  'SKI_RESORT_COOKIE',
] as const;

/** Mirror Cloudflare Worker string bindings into process.env for service modules. */
export function syncWorkerEnv(env?: WorkerBindings): void {
  if (!env) return;
  for (const key of ENV_KEYS) {
    const val = env[key];
    if (typeof val === 'string' && val.length > 0) {
      process.env[key] = val;
    }
  }
}

export function createHonoApp() {
  const app = new Hono<{ Bindings: WorkerBindings }>();

  // Enforce admin authentication (fail closed) and D1 request scoping on all /api/* routes.
  app.use('/api/*', async (c, next) => {
    syncWorkerEnv(c.env);

    const url = new URL(c.req.url);
    if (!isAuthExemptApiPath(url.pathname) && !isPublicReadOnlyApiRequest(c.req.raw)) {
      const authorized = await isAuthorizedApiRequest(c.req.raw, c.env);
      if (!authorized) {
        return c.json(
          { error: 'Unauthorized' },
          401,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    await runWithDatabase(c.env?.DB, next);
  });

  app.route('/api/auth', authRoutes);
  app.route('/api', checkRoutes);
  app.route('/api', configRoutes);
  app.route('/api', systemRoutes);

  // Delegate non-API requests to Cloudflare Workers Static Assets (SPA fallback).
  app.all('*', async (c) => {
    if (c.env?.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text('Not Found', 404);
  });

  return app;
}

export const app = createHonoApp();
