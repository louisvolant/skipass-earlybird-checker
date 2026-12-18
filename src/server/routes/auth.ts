// src/server/routes/auth.ts
// Hono route handlers for admin session login, probing, and logout.

import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createSessionToken,
  getCookieValue,
  verifyAdminPassword,
  verifySessionToken,
} from '../auth/admin-auth.ts';
import type { WorkerBindings } from '../app.ts';

export const authRoutes = new Hono<{ Bindings: WorkerBindings }>();

authRoutes.post('/login', async (c) => {
  try {
    const body = (await c.req.json().catch(() => null)) as { password?: unknown } | null;

    if (typeof body?.password !== 'string' || !(await verifyAdminPassword(body.password, c.env))) {
      return c.json({ success: false, error: 'Invalid credentials' }, 401);
    }

    const token = await createSessionToken(SESSION_TTL_SECONDS, c.env);
    if (!token) {
      return c.json({ success: false, error: 'Authentication is not configured' }, 503);
    }

    setCookie(c, SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });

    return c.json({ success: true });
  } catch (error) {
    console.error('Login error:', error);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});

authRoutes.get('/session', async (c) => {
  try {
    const token = getCookieValue(c.req.raw, SESSION_COOKIE_NAME);
    if (await verifySessionToken(token, c.env)) {
      return c.json({ authenticated: true });
    }
    return c.json({ authenticated: false }, 401);
  } catch (error) {
    console.error('Session check error:', error);
    return c.json({ authenticated: false }, 401);
  }
});

authRoutes.post('/logout', (c) => {
  try {
    setCookie(c, SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: 0,
    });
    return c.json({ success: true });
  } catch (error) {
    console.error('Logout error:', error);
    return c.json({ success: false, error: 'Internal server error' }, 500);
  }
});
