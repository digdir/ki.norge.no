/// <reference types="vitest/config" />
import node from '@astrojs/node';
import { getViteConfig } from 'astro/config';

// Astro's Vite config, so tests can render .astro components with the container API.
// The Cloudflare adapter's dev plugin does not start under Vitest, so tests use the Node adapter,
// as frontend:dev:prod does.
export default getViteConfig(
  {
    test: {
      include: ['src/**/*.test.ts'],
    },
  },
  { adapter: node({ mode: 'standalone' }) },
);
