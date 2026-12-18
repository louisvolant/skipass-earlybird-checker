// src/server/routes/system.ts
// Hono route handlers for database usage stats, cache clearing, and scheduled cron execution.

import { Hono } from 'hono';
import { clearDbUsageCache, getDbUsage } from '../service/db-usage-service.ts';
import { checkSkiPassStation } from '../service/skipass-resort-call.ts';
import { sendMail } from '../service/mailer-service.ts';
import { timingSafeEqualString } from '../utils/crypto-utils.ts';
import type { WorkerBindings } from '../app.ts';

export const systemRoutes = new Hono<{ Bindings: WorkerBindings }>();

systemRoutes.get('/get-db-usage', async (c) => {
  try {
    if (c.req.raw.signal?.aborted) {
      return c.body(null, 499 as never);
    }
    const dbUsage = await getDbUsage();
    c.header('Cache-Control', 'private, max-age=300');
    return c.json({ success: true, dbUsage });
  } catch (error) {
    console.error('Error in /get-db-usage:', error);
    return c.json(
      { success: false, error: 'Failed to fetch database usage', message: (error as Error).message },
      500
    );
  }
});

systemRoutes.post('/clear-cache', (c) => {
  clearDbUsageCache();
  return c.json({ success: true, message: 'Cache cleared' });
});

systemRoutes.get('/scheduler', async (c) => {
  const envSecret = typeof c.env?.CRON_SECRET === 'string' ? c.env.CRON_SECRET : undefined;
  const cronSecret = envSecret || process.env.CRON_SECRET;

  if (!cronSecret) {
    console.error('CRON_SECRET is not configured: refusing to run the scheduler (fail closed)');
    return c.json(
      { error: 'Unauthorized: scheduler is disabled until CRON_SECRET is configured' },
      401
    );
  }

  const authHeader = c.req.header('authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : '';

  if (!(await timingSafeEqualString(bearerToken, cronSecret))) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  try {
    if (c.req.raw.signal?.aborted) {
      return c.body(null, 499 as never);
    }
    console.log('Starting scheduled check...');
    const checkResults = await checkSkiPassStation(c.req.raw.signal);
    const mailResult = await sendMail(checkResults);
    console.log('Mail sending completed:', mailResult);

    return c.json({ message: 'Scheduled check completed', mailResult });
  } catch (error) {
    console.error('Scheduled check failed:', error);
    return c.json(
      { message: 'Scheduled check failed', error: (error as Error).message },
      500
    );
  }
});
