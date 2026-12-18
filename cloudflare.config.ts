// cloudflare.config.ts
// Cloudflare Workers configuration for Vite 8 (@cloudflare/vite-plugin).

import { defineConfig, bindings, triggers } from '@cloudflare/config';

export default defineConfig({
  worker: {
    name: 'skipass-earlybird-checker',
    entrypoint: './src/server/worker.ts',
    compatibilityDate: '2026-09-01',
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    assets: {
      notFoundHandling: 'single-page-application',
    },
    observability: {
      logs: {
        enabled: true,
        invocationLogs: true,
      },
    },
    triggers: [triggers.scheduled({ schedule: '0 7 * * *' })],
    env: {
      DB: bindings.d1({
        name: 'skipass-earlybird-checker-d1',
        id: 'd980ce6d-f007-4ee2-aa4a-edf75e6017b1',
      }),
      ASSETS: bindings.assets(),
    },
  },
});
