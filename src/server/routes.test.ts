import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHonoApp } from './app.ts';
import { createSessionToken, SESSION_COOKIE_NAME } from './auth/admin-auth.ts';

describe('Hono API Route Handlers and Caching', () => {
  const app = createHonoApp();
  const env = { ADMIN_PASSWORD: 'test-admin-password' };

  async function adminHeaders(): Promise<Record<string, string>> {
    const token = await createSessionToken(undefined, env);
    assert.ok(token);
    return {
      'Content-Type': 'application/json',
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
    };
  }

  it('GET /api/get-checks should attach private browser cache headers', async () => {
    const response = await app.request('http://localhost:3000/api/get-checks', {}, env);
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.headers.get('Cache-Control'), 'private, max-age=60');
    const body = await response.json();
    assert.strictEqual(body.success, true);
    assert.ok(Array.isArray(body.checks));
  });

  it('GET /api/get-checker-configuration should mask PII for public callers and return full PII for admins', async () => {
    const publicRes = await app.request(
      'http://localhost:3000/api/get-checker-configuration?isActiveOnly=true',
      {},
      env
    );
    assert.strictEqual(publicRes.status, 200);
    assert.strictEqual(publicRes.headers.get('Cache-Control'), 'private, max-age=60');
    const publicBody = await publicRes.json();
    assert.strictEqual(publicBody.success, true);
    assert.ok(publicBody.configurations.length >= 1);
    assert.ok(publicBody.configurations[0].mail_alert_address.includes('*'));
    assert.ok(publicBody.configurations[0].mail_alert_contact.includes('*'));

    const adminRes = await app.request(
      'http://localhost:3000/api/get-checker-configuration?isActiveOnly=true',
      { headers: await adminHeaders() },
      env
    );
    assert.strictEqual(adminRes.status, 200);
    assert.strictEqual(adminRes.headers.get('Cache-Control'), 'no-store');
    const adminBody = await adminRes.json();
    assert.strictEqual(adminBody.configurations[0].mail_alert_address, 'alerts@example.com');
  });

  it('GET /api/get-check-content should validate check_id query parameter', async () => {
    const missingResponse = await app.request('http://localhost:3000/api/get-check-content', {}, env);
    assert.strictEqual(missingResponse.status, 400);
    const body = await missingResponse.json();
    assert.strictEqual(body.error, 'Missing check_id parameter');

    const notFoundResponse = await app.request(
      'http://localhost:3000/api/get-check-content?check_id=999999',
      {},
      env
    );
    assert.strictEqual(notFoundResponse.status, 404);
  });

  it('POST /api/delete-check-content should validate request payload', async () => {
    const res = await app.request(
      'http://localhost:3000/api/delete-check-content',
      {
        method: 'POST',
        headers: await adminHeaders(),
        body: JSON.stringify({}),
      },
      env
    );
    assert.strictEqual(res.status, 400);
    const body = await res.json();
    assert.strictEqual(body.error, 'Missing check_id parameter');
  });

  it('POST /api/update-checker-configuration should validate configuration ID and fields', async () => {
    const headers = await adminHeaders();
    const missingIdRes = await app.request(
      'http://localhost:3000/api/update-checker-configuration',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ is_active: true }),
      },
      env
    );
    assert.strictEqual(missingIdRes.status, 400);
    assert.strictEqual((await missingIdRes.json()).error, 'Configuration ID is required');

    const cases: Array<[Record<string, unknown>, string]> = [
      [{ id: 1, mail_alert_address: 'not-an-email' }, 'Invalid mail_alert_address: valid email address expected'],
      [{ id: 1, mail_alert_address: 'evil@example.com<script>' }, 'Invalid mail_alert_address: valid email address expected'],
      [{ id: 1, targetDate: '20/12/2026' }, 'Invalid targetDate: YYYY-MM-DD expected'],
      [{ id: 1, targetLabel: '' }, 'Invalid targetLabel: non-empty text of 100 characters max expected'],
      [{ id: 1, targetUrl: 'javascript:alert(1)' }, 'Invalid targetUrl: valid http or https URL expected'],
      [{ id: 1, mail_alert_contact: '<img src=x onerror=alert(1)>' }, 'Invalid mail_alert_contact: non-empty text of 100 characters max expected'],
      [{ id: 1, is_active: 'yes' }, 'Invalid is_active: boolean expected'],
    ];

    for (const [payload, expectedError] of cases) {
      const res = await app.request(
        'http://localhost:3000/api/update-checker-configuration',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        },
        env
      );
      assert.strictEqual(res.status, 400, `expected 400 for payload: ${JSON.stringify(payload)}`);
      assert.strictEqual((await res.json()).error, expectedError);
    }
  });

  it('POST /api/create-checker-configuration and /api/delete-checker-configuration should create, validate, and delete configs', async () => {
    const headers = await adminHeaders();
    const badRes = await app.request(
      'http://localhost:3000/api/create-checker-configuration',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          targetDate: '2026-12-20',
          targetLabel: 'New Resort',
          targetUrl: 'ftp://invalid-scheme.example.com',
        }),
      },
      env
    );
    assert.strictEqual(badRes.status, 400);

    const createRes = await app.request(
      'http://localhost:3000/api/create-checker-configuration',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          is_active: true,
          targetDate: '2026-12-22',
          targetLabel: 'Chamonix EarlyBird',
          targetUrl: 'https://shop.chamonix.example.com/passes',
          is_mail_alert: false,
          mail_alert_address: '',
          mail_alert_contact: '',
        }),
      },
      env
    );
    assert.strictEqual(createRes.status, 201);
    const createdBody = await createRes.json();
    assert.strictEqual(createdBody.success, true);
    assert.strictEqual(createdBody.configuration.targetUrl, 'https://shop.chamonix.example.com/passes');

    const deleteRes = await app.request(
      'http://localhost:3000/api/delete-checker-configuration',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ id: createdBody.configuration.id }),
      },
      env
    );
    assert.strictEqual(deleteRes.status, 200);
    assert.strictEqual((await deleteRes.json()).success, true);
  });

  it('GET /api/get-db-usage should include private browser cache headers', async () => {
    const response = await app.request('http://localhost:3000/api/get-db-usage', {}, env);
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.headers.get('Cache-Control'), 'private, max-age=300');
    const body = await response.json();
    assert.strictEqual(body.success, true);
    assert.ok(body.dbUsage);
    assert.strictEqual(typeof body.dbUsage.size, 'string');
    assert.strictEqual(typeof body.dbUsage.collections, 'number');
  });

  it('POST /api/clear-cache should succeed and clear in-memory cache', async () => {
    const response = await app.request(
      'http://localhost:3000/api/clear-cache',
      { method: 'POST', headers: await adminHeaders() },
      env
    );
    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(await response.json(), { success: true, message: 'Cache cleared' });
  });

  it('GET /api/scheduler should enforce CRON_SECRET authorization', async () => {
    const originalSecret = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      const unsetRes = await app.request('http://localhost:3000/api/scheduler', {}, env);
      assert.strictEqual(unsetRes.status, 401);

      const cronEnv = { ...env, CRON_SECRET: 'secret-test-token-123' };
      const unauthorizedRes = await app.request('http://localhost:3000/api/scheduler', {}, cronEnv);
      assert.strictEqual(unauthorizedRes.status, 401);

      const invalidRes = await app.request(
        'http://localhost:3000/api/scheduler',
        { headers: { Authorization: 'Bearer wrong-token' } },
        cronEnv
      );
      assert.strictEqual(invalidRes.status, 401);

      const nonBearerRes = await app.request(
        'http://localhost:3000/api/scheduler',
        { headers: { Authorization: 'secret-test-token-123' } },
        cronEnv
      );
      assert.strictEqual(nonBearerRes.status, 401);
    } finally {
      if (originalSecret !== undefined) {
        process.env.CRON_SECRET = originalSecret;
      } else {
        delete process.env.CRON_SECRET;
      }
    }
  });
});
