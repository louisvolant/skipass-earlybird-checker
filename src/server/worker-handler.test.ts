import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker, type WorkerHandler } from './worker.ts';
import { createHonoApp } from './app.ts';

describe('Hono Worker Entrypoint and Auth Gate', () => {
  it('should delegate non-API routes to ASSETS fetcher when available', async () => {
    const worker = createWorker(createHonoApp());
    const mockCtx = { waitUntil: () => {} };
    const req = new Request('http://localhost:3000/');

    const res = await worker.fetch(
      req,
      {
        ASSETS: {
          fetch: async () => new Response('<html>SPA</html>', { status: 200 }),
        },
      },
      mockCtx
    );
    assert.strictEqual(res.status, 200);
    assert.strictEqual(await res.text(), '<html>SPA</html>');
  });

  it('should allow public read-only GET API requests without a session', async () => {
    const mockHandler: WorkerHandler = {
      fetch: async (req) => new Response(`OK: ${new URL(req.url).pathname}`, { status: 200 }),
    };
    const app = createHonoApp();
    // Test directly against Hono auth middleware + worker wrapper
    const worker = createWorker(app);
    const mockCtx = { waitUntil: () => {} };

    for (const pathname of [
      '/api/get-checks',
      '/api/get-check-content?check_id=999999',
      '/api/get-checker-configuration',
      '/api/get-db-usage',
    ]) {
      const req = new Request(`http://localhost:3000${pathname}`, { method: 'GET' });
      const res = await worker.fetch(req, {}, mockCtx);
      assert.notStrictEqual(res.status, 401, `expected GET ${pathname} to be publicly accessible`);
    }
    assert.ok(mockHandler);
  });

  it('should return 401 for unauthenticated mutating or admin API requests (fail closed)', async () => {
    const worker = createWorker(createHonoApp());
    const mockCtx = { waitUntil: () => {} };

    for (const [method, pathname] of [
      ['POST', '/api/update-checker-configuration'],
      ['POST', '/api/create-checker-configuration'],
      ['POST', '/api/delete-checker-configuration'],
      ['POST', '/api/delete-check-content'],
      ['POST', '/api/force-check'],
      ['POST', '/api/clear-cache'],
      ['POST', '/api/get-checks'],
    ]) {
      const req = new Request(`http://localhost:3000${pathname}`, { method });
      const res = await worker.fetch(req, {}, mockCtx);
      assert.strictEqual(res.status, 401, `expected ${method} ${pathname} to fail closed with 401`);
      assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');
      const body = await res.json();
      assert.strictEqual(body.error, 'Unauthorized');
    }
  });

  it('should forward mutating API requests carrying a valid admin session cookie', async () => {
    const { createSessionToken } = await import('./auth/admin-auth.ts');
    const env = { ADMIN_PASSWORD: 'admin-password-test' };
    const token = await createSessionToken(undefined, env);
    assert.ok(token);

    const worker = createWorker(createHonoApp());
    const mockCtx = { waitUntil: () => {} };
    const req = new Request('http://localhost:3000/api/clear-cache', {
      method: 'POST',
      headers: { cookie: `admin_session=${token}` },
    });

    const res = await worker.fetch(req, env, mockCtx);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.success, true);
  });

  it('should forward exempt auth routes without a session', async () => {
    const worker = createWorker(createHonoApp());
    const mockCtx = { waitUntil: () => {} };

    const sessionReq = new Request('http://localhost:3000/api/auth/session');
    const sessionRes = await worker.fetch(sessionReq, {}, mockCtx);
    assert.strictEqual(sessionRes.status, 401);
    const sessionBody = await sessionRes.json();
    assert.strictEqual(sessionBody.authenticated, false);
  });

  it('should intercept malformed URLs and return 400 without crashing', async () => {
    let handlerCalled = false;
    const mockHandler: WorkerHandler = {
      fetch: async () => {
        handlerCalled = true;
        return new Response('Should not be called', { status: 200 });
      },
    };

    const worker = createWorker(mockHandler);
    const mockCtx = { waitUntil: () => {} };
    const malformedReq = { url: 'http://[invalid-ipv6-bracket' } as unknown as Request;

    const res = await worker.fetch(malformedReq, {}, mockCtx);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(handlerCalled, false);
    assert.strictEqual(await res.text(), 'Bad Request: Malformed URL');
  });

  it('should catch uncaught exceptions and return 500 JSON preventing Error 1101', async () => {
    const mockHandler: WorkerHandler = {
      fetch: async () => {
        throw new TypeError('Simulated unexpected crash in Hono handler');
      },
    };

    const worker = createWorker(mockHandler);
    const mockCtx = { waitUntil: () => {} };
    const req = new Request('http://localhost:3000/');

    const res = await worker.fetch(req, {}, mockCtx);
    assert.strictEqual(res.status, 500);
    assert.strictEqual(res.headers.get('Content-Type'), 'application/json');

    const body = await res.json();
    assert.strictEqual(body.error, 'Internal Server Error');
    assert.strictEqual(body.message, 'Simulated unexpected crash in Hono handler');
  });

  it('should handle scheduled events and pass CRON_SECRET header', async () => {
    let capturedAuth: string | null = null;
    const mockHandler: WorkerHandler = {
      fetch: async (req) => {
        capturedAuth = req.headers.get('Authorization');
        return new Response('OK', { status: 200 });
      },
    };

    const worker = createWorker(mockHandler);
    let promiseResolved = false;
    const mockCtx = {
      waitUntil: (promise: Promise<unknown>) => {
        promise.then(() => {
          promiseResolved = true;
        });
      },
    };

    await worker.scheduled(
      { cron: '0 7 * * *', type: 'scheduled', scheduledTime: Date.now() },
      { CRON_SECRET: 'test-cron-secret-123' },
      mockCtx
    );

    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.strictEqual(capturedAuth, 'Bearer test-cron-secret-123');
    assert.strictEqual(promiseResolved, true);
  });
});
