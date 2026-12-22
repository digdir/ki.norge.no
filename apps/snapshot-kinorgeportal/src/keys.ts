/**
 * Storage layout of a snapshot. Written by the workflow (src/workflow.ts) and read by the fallback
 * fetch handler (src/fallback.ts) in this worker.
 *
 * fallback:mode in KV is also read by cache-kinorgeportal (src/fallback-switch.ts).
 *
 * R2 (bucket kinorgeportal-snapshots-{env}):
 *   snapshots/{id}/p{pathname}        one object per page or static asset, at its pagePath() ("/" is stored as /index.html)
 *   snapshots/{id}/p/media/...?{q}    a resized Umbraco image, exactly as pages ask for it (see storagePath)
 *   snapshots/{id}/p/eksempler?side=N one page of the "Alle eksempler" list (see storagePath)
 *   snapshots/{id}/manifest.json      summary of the snapshot (see SnapshotManifest)
 *   snapshots/{id}/redirects.json     { "/old/path": "/new/path" } for 3xx responses seen during the run.
 *                                     Same-site targets are paths (with query string); other sites keep the full URL.
 *   snapshots/{id}/headers.json       the security headers each stored path was served with (see StoredHeaders)
 *   snapshots/{id}/404.html           the site's 404 page. Serve with status 404.
 *   snapshots/{id}/unlisted.json      [{ path, linkedFrom }] every internal link that is still missing (see manifest.unlisted)
 *   snapshots/{id}/promoted           empty; the snapshot passed validation and was promoted (see cleanupSnapshots)
 *
 * KV (namespace kinorgeportal-fallback-{env}):
 *   snapshot:current                  JSON SnapshotPointer. Written only after a snapshot passes validation.
 *   fallback:mode                     "on" | "off". Set manually (see docs/snapshot-fallback.md). Read by cache-kinorgeportal.
 */

export const SNAPSHOT_PREFIX = 'snapshots/';
export const CURRENT_POINTER_KEY = 'snapshot:current';
/** Test runs (a few pages) get ids like test-2026-11-10T09-15-00-000Z. They are never promoted or cleaned up automatically. */
export const TEST_SNAPSHOT_ID_PREFIX = 'test-';

export type SnapshotPointer = {
	id: string;
	createdAt: string;
};

export type SnapshotManifest = {
	id: string;
	createdAt: string;
	completedAt: string;
	siteOrigin: string;
	trigger: string;
	/** True for test runs started with `limit` or `paths`. */
	test?: boolean;
	/** Pages taken from the sitemap (or the test selection). */
	sitemapUrls: number;
	/** Files the frontend renders without a CMS node (EXTRA_PATHS). 0 for test runs with explicit paths. */
	extraPaths?: number;
	/** Extra paths that answered 404 in this environment (for example /llms.txt without content). Not a failure. */
	unavailable?: string[];
	/** Pages and files stored, out of sitemapUrls + extraPaths - unavailable. */
	pages: number;
	/**
	 * Pages found by following internal links that are not in the page list (see LINKED_PAGES_LIMIT).
	 * Not part of validation: they are a bonus on top of the listed pages.
	 */
	linked?: {
		/** Rounds used (links on linked pages are followed too, see MAX_LINK_ROUNDS). */
		rounds: number;
		/** Links fetched or left out, over all rounds. Not in the page list and not a known redirect. */
		candidates: number;
		/** Links not fetched, because of the limit or the last round. They are reported in unlisted. */
		skipped: number;
		stored: number;
		redirects: number;
		/** Usually broken links in content (404). */
		failed: { path: string; status: number | string }[];
	};
	/** 1 when the 404 page was stored. */
	notFoundPages?: number;
	assets: number;
	redirects: number;
	failed: { path: string; status: number | string }[];
	/**
	 * Internal links that are still missing after the linked round: neither listed, captured nor a known redirect.
	 * These pages will be missing in fallback mode. Not a validation error, but should be close to 0.
	 * The full list is in unlisted.json.
	 */
	unlisted?: { count: number; sample: UnlistedLink[] };
};

export type UnlistedLink = {
	path: string;
	/** The first captured page where the link was found. */
	linkedFrom: string;
};

/** Sortable, URL- and key-safe id, e.g. 2026-11-09T02-00-00-000Z */
export function createSnapshotId(date: Date): string {
	return date.toISOString().replace(/[:.]/g, '-');
}

export function snapshotRoot(id: string): string {
	return `${SNAPSHOT_PREFIX}${id}/`;
}

/**
 * The form pages are listed, linked and stored in: ki.norge.no has no trailing slash ("/artikler/foo"), and Astro
 * answers "/artikler/foo/" with the same page.
 */
export function pagePath(path: string): string {
	return path.length > 1 && path.endsWith('/') ? path.replace(/\/+$/, '') || '/' : path;
}

/** Key for a page or file. `path` is URL.pathname as-is (already percent-encoded), or a storagePath() with query. */
export function objectKey(id: string, path: string): string {
	const absolute = pagePath(path.startsWith('/') ? path : `/${path}`);
	const file = absolute === '/' ? '/index.html' : absolute;
	return `${snapshotRoot(id)}p${file}`;
}

/**
 * Query parameters that change the response, per path. A path that ends in "/" covers everything under it, any
 * other path only itself. Anything else (cache busters like ?t=123, link labels like ?fra=) is ignored, so it does not
 * hide a stored file. Parameter names are compared without case.
 */
const STORED_QUERY_PARAMS: [path: string, params: ReadonlySet<string>][] = [
	[
		'/media/',
		// Umbraco/ImageSharp image processing.
		new Set([
			'width', 'height', 'rmode', 'ranchor', 'rxy', 'rsampler', 'rcolor', 'compand', 'orient',
			'format', 'quality', 'bgcolor', 'crop', 'cc', 'mode', 'anchor', 'v', 'hmac',
		]),
	],
	// The "Alle eksempler" list is split into pages on the server (AlleEksemplerListe.astro in the frontend).
	['/eksempler', new Set(['side'])],
];

/**
 * The path a page or file is stored under: its pagePath() plus the query parameters that change the response, sorted,
 * so the same request always gets the same key. Astro writes media URLs as
 * "/media/a/b.png??rmode=max&width=698&height=488" (two question marks), which becomes
 * "/media/a/b.png?height=488&rmode=max&width=698", and "/eksempler/?side=2" becomes "/eksempler?side=2". Without such
 * parameters (most pages, documents, the original image) it is just the pathname.
 */
export function storagePath(url: URL): string {
	const pathname = pagePath(url.pathname);
	const allowed = STORED_QUERY_PARAMS.find(([path]) => coversPath(path, pathname))?.[1];
	if (!allowed) return pathname;

	const params = new URLSearchParams(url.search.replace(/^\?+/, ''));
	const kept = new URLSearchParams([...params].filter(([name]) => allowed.has(name.toLowerCase())));
	kept.sort();
	const query = kept.toString();
	return query ? `${pathname}?${query}` : pathname;
}

function coversPath(path: string, pathname: string): boolean {
	return path.endsWith('/') ? pathname.startsWith(path) : pathname === path;
}

export function manifestKey(id: string): string {
	return `${snapshotRoot(id)}manifest.json`;
}

export function notFoundKey(id: string): string {
	return `${snapshotRoot(id)}404.html`;
}

export function headersKey(id: string): string {
	return `${snapshotRoot(id)}headers.json`;
}

/**
 * Response headers that are replayed in fallback mode. The frontend sets them in middleware, and R2 keeps only the
 * content type. The CSP alone is over the 2 KB R2 allows for custom metadata, so they are kept in headers.json.
 */
export const REPLAYED_HEADERS = [
	'content-security-policy',
	'strict-transport-security',
	'x-content-type-options',
	'referrer-policy',
	'permissions-policy',
	'content-signal',
	'x-frame-options',
] as const;

/** The path the 404 page's headers are stored under in headers.json. */
export const NOT_FOUND_HEADERS_PATH = '404';

/**
 * headers.json: each distinct set of headers once, and the index of the set each stored path was served with.
 * Most pages share the same set, so this stays small however many pages there are.
 */
export type StoredHeaders = {
	sets: Record<string, string>[];
	paths: Record<string, number>;
};

export function unlistedKey(id: string): string {
	return `${snapshotRoot(id)}unlisted.json`;
}

export function promotedKey(id: string): string {
	return `${snapshotRoot(id)}promoted`;
}

export function redirectsKey(id: string): string {
	return `${snapshotRoot(id)}redirects.json`;
}
