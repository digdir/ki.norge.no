import { serveFallback } from './fallback';

export { SnapshotWorkflow } from './workflow';

/**
 * snapshot-kinorgeportal
 *
 * Takes a full snapshot of ki.norge.no into R2, so cache-kinorgeportal can serve the site when Umbraco or Azure is
 * down. See docs/snapshot-fallback.md.
 *
 * Starts a SnapshotWorkflow instance:
 *   - on a schedule, in environments that have a cron trigger in wrangler.jsonc
 *   - manually: pnpm wrangler workflows trigger snapshot-kinorgeportal-<env> '{"trigger":"manual"}'
 *
 * fetch() serves the site from the current snapshot (src/fallback.ts). The worker has no public route: requests only
 * arrive through the SNAPSHOT binding in cache-kinorgeportal, when fallback mode is on.
 */
export default {
	async scheduled(_controller, env, ctx) {
		ctx.waitUntil(
			env.SNAPSHOT_WORKFLOW.create({ params: { trigger: 'cron' } }).then((instance) => {
				console.log(`Started snapshot workflow instance ${instance.id}`);
			}),
		);
	},

	async fetch(request, env) {
		return serveFallback(request, env);
	},
} satisfies ExportedHandler<Env>;
