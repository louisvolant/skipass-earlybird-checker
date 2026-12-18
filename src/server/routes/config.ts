// src/server/routes/config.ts
// Hono route handlers for reading, creating, updating, and deleting checker configurations.

import { Hono } from 'hono';
import {
  createConfiguration,
  deleteConfiguration,
  getConfigurations,
  updateConfiguration,
} from '../service/checker-configuration-service.ts';
import { isAuthorizedApiRequest } from '../auth/admin-auth.ts';
import {
  formatConfigurationResponse,
  validateAndMapConfigurationFields,
  type ConfigurationRequestPayload,
} from '../utils/configuration-payload.ts';
import type { WorkerBindings } from '../app.ts';

export const configRoutes = new Hono<{ Bindings: WorkerBindings }>();

configRoutes.get('/get-checker-configuration', async (c) => {
  try {
    if (c.req.raw.signal?.aborted) {
      return c.body(null, 499 as never);
    }
    const isActiveOnly = c.req.query('isActiveOnly') === 'true';
    const isAdmin = await isAuthorizedApiRequest(c.req.raw, c.env);
    const configurations = await getConfigurations(isActiveOnly);

    c.header('Cache-Control', isAdmin ? 'no-store' : 'private, max-age=60');
    return c.json({
      success: true,
      configurations: configurations.map((config) => formatConfigurationResponse(config, isAdmin)),
    });
  } catch (error) {
    console.error('Error fetching configurations:', error);
    return c.json({ success: false, error: 'Failed to fetch checker configurations' }, 500);
  }
});

configRoutes.post('/create-checker-configuration', async (c) => {
  try {
    const body = (await c.req.json()) as ConfigurationRequestPayload;
    const { error, dbFields } = validateAndMapConfigurationFields(body, {
      requireRequiredFields: true,
    });

    if (error || !dbFields) {
      return c.json({ success: false, error: error || 'Invalid payload' }, 400);
    }

    const createdConfig = await createConfiguration({
      is_active: (dbFields.is_active as boolean | undefined) ?? true,
      target_date: dbFields.target_date as string,
      target_label: dbFields.target_label as string,
      target_url: (dbFields.target_url as string | null | undefined) ?? null,
      is_mail_alert: (dbFields.is_mail_alert as boolean | undefined) ?? false,
      mail_alert_address: (dbFields.mail_alert_address as string | null | undefined) ?? null,
      mail_alert_contact: (dbFields.mail_alert_contact as string | null | undefined) ?? null,
    });

    return c.json(
      {
        success: true,
        configuration: formatConfigurationResponse(createdConfig, true),
      },
      201
    );
  } catch (error) {
    return c.json(
      { success: false, error: 'Failed to create configuration', message: (error as Error).message },
      500
    );
  }
});

configRoutes.post('/update-checker-configuration', async (c) => {
  try {
    const body = (await c.req.json()) as ConfigurationRequestPayload;
    const { id, ...updatedFields } = body;

    if (!id || typeof id !== 'number') {
      return c.json({ success: false, error: 'Configuration ID is required' }, 400);
    }

    const { error, dbFields } = validateAndMapConfigurationFields(updatedFields, {
      requireRequiredFields: false,
    });
    if (error || !dbFields) {
      return c.json({ success: false, error: error || 'Invalid payload' }, 400);
    }

    const updatedConfig = await updateConfiguration(id, dbFields);

    return c.json({
      success: true,
      configuration: formatConfigurationResponse(updatedConfig, true),
    });
  } catch (error) {
    return c.json(
      { success: false, error: 'Failed to update configuration', message: (error as Error).message },
      500
    );
  }
});

configRoutes.post('/delete-checker-configuration', async (c) => {
  try {
    const body = (await c.req.json()) as { id?: unknown };
    const id = body.id;

    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
      return c.json({ success: false, error: 'Valid configuration ID is required' }, 400);
    }

    const deleted = await deleteConfiguration(id);
    if (!deleted) {
      return c.json({ success: false, error: 'Configuration not found' }, 404);
    }

    return c.json({ success: true, message: 'Configuration deleted successfully', id });
  } catch (error) {
    return c.json(
      { success: false, error: 'Failed to delete configuration', message: (error as Error).message },
      500
    );
  }
});
