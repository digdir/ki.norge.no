import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

// Wrangler reads required secrets from the environment and warns about any that are missing.
process.env.CLOUDFLARE_ANALYTICS_TOKEN = 'test-token';

export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			wrangler: { configPath: './wrangler.jsonc' },
			miniflare: {
				bindings: {
					TEST_MIGRATIONS: await readD1Migrations('./migrations'),
					// The real zone id is set in wrangler.jsonc once it is known; the tests need one either way.
					ANALYTICS_ZONE_ID: 'test-zone',
				},
			},
		})),
	],
});
