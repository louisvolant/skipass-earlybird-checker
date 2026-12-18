// src/server/worker.ts
// Cloudflare Worker entrypoint combining the Hono application with top-level
// error boundaries, malformed URL defense, and scheduled cron execution.

import { app, syncWorkerEnv, type WorkerBindings } from './app.ts';

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
  props?: unknown;
}

export interface WorkerHandler {
  fetch(request: Request, env: WorkerBindings, ctx: ExecutionContext): Response | Promise<Response>;
}

const defaultHandler: WorkerHandler = {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx as never),
};

export function createWorker(handler: WorkerHandler = defaultHandler) {
  return {
    async fetch(request: Request, env: WorkerBindings, ctx: ExecutionContext): Promise<Response> {
      try {
        // Validate URL early to catch malformed percent-encodings or probe URIs from bots.
        try {
          new URL(request.url);
        } catch {
          return new Response('Bad Request: Malformed URL', {
            status: 400,
            headers: { 'Content-Type': 'text/plain' },
          });
        }

        return await handler.fetch(request, env, ctx);
      } catch (err: unknown) {
        console.error('[Worker Fatal Error] Unhandled exception in fetch handler:', err);
        return new Response(
          JSON.stringify({
            error: 'Internal Server Error',
            message: err instanceof Error ? err.message : 'Unknown worker exception',
          }),
          {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
    },

    async scheduled(
      event: { cron: string; type: string; scheduledTime: number },
      env: WorkerBindings,
      ctx: ExecutionContext
    ) {
      console.log(`[Worker Cron] Triggered scheduled event for cron: ${event.cron}`);
      syncWorkerEnv(env);
      const url = new URL('/api/scheduler', 'http://localhost');
      const headers = new Headers();
      if (env.CRON_SECRET) {
        headers.set('Authorization', `Bearer ${env.CRON_SECRET}`);
      }
      const request = new Request(url.toString(), {
        method: 'GET',
        headers,
      });
      ctx.waitUntil(
        Promise.resolve(handler.fetch(request, env, ctx))
          .then((res: Response) => {
            console.log(`[Worker Cron] Scheduler responded with HTTP status: ${res.status}`);
          })
          .catch((err: unknown) => {
            console.error('[Worker Cron] Scheduled check failed:', err);
          })
      );
    },
  };
}

export default createWorker();
