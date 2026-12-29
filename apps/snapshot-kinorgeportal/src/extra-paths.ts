/**
 * Files the frontend renders itself, without an Umbraco node, so they are not in sitemap.xml.
 * They are the same in every environment, so they live in code rather than in wrangler.jsonc.
 *
 * Keep in sync with apps/frontend/src/pages/ (robots.txt.ts, llms.txt.ts, sitemap.xml.ts, .well-known/).
 * /ki-tiltak and /ki-tiltak/del are code-driven too, but the sitemap lists them (STATIC_ROUTES in lib/sitemap.ts).
 */
export const EXTRA_PATHS = [
	'/robots.txt',
	'/llms.txt',
	'/sitemap.xml',
	'/.well-known/security.txt',
	'/.well-known/agent-skills/index.json',
] as const;

/**
 * The 404 page is captured by requesting a path that does not exist.
 * Served with status 404 for paths that are not in the snapshot (src/fallback.ts).
 */
export const NOT_FOUND_PROBE = '/__snapshot-404__';
