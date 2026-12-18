// src/server/routes/checks.ts
// Hono route handlers for check history retrieval, inspection, deletion, and manual execution.

import { Hono } from 'hono';
import {
  deleteCheckContent,
  getCheckContent,
  getCheckList,
} from '../service/checker-history-service.ts';
import { checkSkiPassStation } from '../service/skipass-resort-call.ts';
import { sendMail } from '../service/mailer-service.ts';
import type { WorkerBindings } from '../app.ts';

export const checkRoutes = new Hono<{ Bindings: WorkerBindings }>();

checkRoutes.get('/get-checks', async (c) => {
  try {
    if (c.req.raw.signal?.aborted) {
      return c.body(null, 499 as never);
    }

    const checkList = await getCheckList();
    const formattedData = checkList.map((check) => ({
      id: check.id,
      timestamp: check.created_at,
      httpCode: check.http_code,
      url: check.full_url,
      targetDate: check.target_date,
      targetLabel: check.target_label,
      price: check.price,
      hasContent: !!check.price,
    }));

    c.header('Cache-Control', 'private, max-age=60');
    return c.json({ success: true, checks: formattedData });
  } catch (error) {
    console.error('Error fetching checks:', error);
    return c.json({ error: 'Error fetching check history' }, 500);
  }
});

checkRoutes.get('/get-check-content', async (c) => {
  try {
    const checkIdParam = c.req.query('check_id');
    if (!checkIdParam) {
      return c.json({ error: 'Missing check_id parameter' }, 400);
    }

    const data = await getCheckContent(Number(checkIdParam));
    if (!data) {
      return c.json({ error: 'Content not found for the given check_id' }, 404);
    }

    c.header('Cache-Control', 'private, max-age=3600');
    return c.json({
      success: true,
      content: {
        id: data.id,
        timestamp: data.created_at,
        httpCode: data.http_code,
        url: data.full_url,
        targetDate: data.target_date,
        targetLabel: data.target_label,
        price: data.price,
        contentData: data.response_text || null,
      },
    });
  } catch (error) {
    console.error('Unexpected error:', error);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

checkRoutes.post('/delete-check-content', async (c) => {
  try {
    const body = (await c.req.json()) as { check_id?: number };
    const { check_id } = body;

    if (!check_id) {
      return c.json({ success: false, error: 'Missing check_id parameter' }, 400);
    }

    const deleted = await deleteCheckContent(check_id);
    if (!deleted) {
      return c.json({ success: false, error: 'Check not found' }, 404);
    }

    return c.json({ success: true, message: 'Check deleted successfully', check_id });
  } catch (error) {
    console.error('Error deleting check:', error);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

checkRoutes.post('/force-check', async (c) => {
  try {
    if (c.req.raw.signal?.aborted) {
      return c.body(null, 499 as never);
    }

    console.log('Manual check requested...');
    const checkResults = await checkSkiPassStation(c.req.raw.signal);
    const mailResult = await sendMail(checkResults);

    return c.json({
      success: true,
      message: 'Check completed and stored',
      mailResult,
    });
  } catch (error) {
    if (c.req.raw.signal?.aborted) {
      return c.body(null, 499 as never);
    }
    console.error('Error during manual check:', error);
    return c.json(
      {
        success: false,
        message: 'Internal server error',
        error: (error as Error).message,
      },
      500
    );
  }
});
