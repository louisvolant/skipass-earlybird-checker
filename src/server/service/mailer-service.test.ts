import { describe, it, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MAILJET_SEND_URL, buildMailjetAuthHeader } from '../config/mailjet.ts';
import { sendMail } from './mailer-service.ts';

describe('Mailer Service (native fetch Mailjet v3.1 client)', () => {
  const originalKey = process.env.MAILJET_API_KEY;
  const originalSecret = process.env.MAILJET_SECRET_KEY;
  const originalOrigin = process.env.MAIL_ORIGIN_ADDRESS;

  beforeEach(() => {
    process.env.MAILJET_API_KEY = 'test-key';
    process.env.MAILJET_SECRET_KEY = 'test-secret';
    process.env.MAIL_ORIGIN_ADDRESS = 'alerts@example.com';
  });

  afterEach(() => {
    if (originalKey !== undefined) process.env.MAILJET_API_KEY = originalKey;
    else delete process.env.MAILJET_API_KEY;
    if (originalSecret !== undefined) process.env.MAILJET_SECRET_KEY = originalSecret;
    else delete process.env.MAILJET_SECRET_KEY;
    if (originalOrigin !== undefined) process.env.MAIL_ORIGIN_ADDRESS = originalOrigin;
    else delete process.env.MAIL_ORIGIN_ADDRESS;
  });

  it('should skip sending when no found result has mail alerts enabled', async () => {
    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      throw new Error('fetch should not be called');
    });
    try {
      const res = await sendMail([
        {
          configId: 1,
          target_date: '2026-12-20',
          target_label: 'Val Cenis',
          is_mail_alert: true,
          found: false,
        },
      ]);
      assert.deepStrictEqual(res, { status: 'skipped', messagesSent: 0 });
      assert.strictEqual(fetchMock.mock.callCount(), 0);
    } finally {
      fetchMock.mock.restore();
    }
  });

  it('should POST escaped alert payloads to Mailjet v3.1 with Basic auth', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const fetchMock = mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(JSON.stringify({ Messages: [{ Status: 'success' }] }), { status: 200 });
    });

    try {
      const res = await sendMail([
        {
          configId: 1,
          target_date: '2026-12-20',
          target_label: 'Val Cenis <b>Deal</b>',
          is_mail_alert: true,
          mail_alert_address: 'user@example.com',
          mail_alert_contact: 'Alice',
          found: true,
          price: '399',
        },
      ]);

      assert.deepStrictEqual(res, { status: 'success', messagesSent: 1 });
      assert.strictEqual(capturedUrl, MAILJET_SEND_URL);
      assert.strictEqual(capturedInit?.method, 'POST');
      const headers = capturedInit?.headers as Record<string, string>;
      assert.strictEqual(headers.Authorization, buildMailjetAuthHeader('test-key', 'test-secret'));
      const body = JSON.parse(String(capturedInit?.body));
      assert.strictEqual(body.Messages.length, 1);
      assert.ok(body.Messages[0].HTMLPart.includes('Val Cenis &lt;b&gt;Deal&lt;/b&gt;'));
      assert.ok(!body.Messages[0].HTMLPart.includes('<b>Deal</b>'));
    } finally {
      fetchMock.mock.restore();
    }
  });

  it('should throw when Mailjet responds with a non-OK status', async () => {
    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      return new Response('Unauthorized', { status: 401 });
    });

    try {
      await assert.rejects(
        () =>
          sendMail([
            {
              configId: 1,
              target_date: '2026-12-20',
              target_label: 'Val Cenis',
              is_mail_alert: true,
              mail_alert_address: 'user@example.com',
              found: true,
              price: '399',
            },
          ]),
        /Mailjet API responded with HTTP 401/
      );
    } finally {
      fetchMock.mock.restore();
    }
  });
});
