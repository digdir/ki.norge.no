/**
 * Fallback mode: answers requests from the current snapshot in R2, without calling the frontend or Umbraco.
 * Only reached through the SNAPSHOT binding in cache-kinorgeportal, which checks fallback:mode.
 * See docs/snapshot-fallback.md.
 */
import {
	CURRENT_POINTER_KEY,
	headersKey,
	NOT_FOUND_HEADERS_PATH,
	notFoundKey,
	objectKey,
	pagePath,
	redirectsKey,
	storagePath,
	type SnapshotPointer,
	type StoredHeaders,
} from './keys';
import { hasFileExtension } from './paths';

export type FallbackEnv = {
	SNAPSHOTS: R2Bucket;
	FALLBACK_KV: KVNamespace;
};

/** Set on every fallback response, with the snapshot id, so it is easy to see where a page came from. */
export const SNAPSHOT_HEADER = 'x-kinorge-snapshot';

/** snapshot:current, redirects.json and headers.json are kept in memory for a short while, so most requests only read the page. */
const KV_CACHE_TTL_SECONDS = 30;
const MEMO_TTL_MS = 15_000;

/**
 * Fallback responses are cached at the edge like pages from the frontend, so cache-kinorgeportal serves repeat
 * requests from the edge cache. One hour rather than the frontend's ten minutes, since the snapshot does not change
 * while fallback is on, but short enough that a forgotten purge after turning it off fixes itself.
 */
const PAGE_CACHE_CONTROL = 'public, s-maxage=3600, max-age=0, must-revalidate';
const STATIC_CACHE_CONTROL = 'public, s-maxage=3600, max-age=300';

type SnapshotFiles = { id: string; redirects: Record<string, string>; headers: StoredHeaders };

let pointerMemo: { value: SnapshotPointer | null; expires: number } | undefined;
let filesMemo: SnapshotFiles | undefined;

/** For tests: forget values cached in this isolate. */
export function resetFallbackMemo(): void {
	pointerMemo = undefined;
	filesMemo = undefined;
}

/** Serves a request from the current snapshot. */
export async function serveFallback(request: Request, env: FallbackEnv): Promise<Response> {
	const pointer = await readPointer(env.FALLBACK_KV);
	if (!pointer) return unavailable('none');
	const snapshot = await readSnapshotFiles(env.SNAPSHOTS, pointer.id);
	// cache-kinorgeportal sends only GET requests here. Anything else goes to the frontend.
	if (request.method !== 'GET') return unavailable(snapshot.id);

	const url = new URL(request.url);
	const target = findRedirect(snapshot.redirects, url.pathname);
	if (target) return redirect(snapshot.id, redirectLocation(target, url));

	const found = url.pathname.startsWith('/media/')
		? await serveMedia(env.SNAPSHOTS, snapshot, url)
		: await serveUrl(env.SNAPSHOTS, snapshot, url);
	return found ?? serveNotFound(env.SNAPSHOTS, snapshot);
}

/**
 * Finds the redirect for a path, trying the forms the snapshot may have stored it in
 * ('/a/b', '/a/b/', and with repeated slashes collapsed).
 */
export function findRedirect(redirects: Record<string, string>, pathname: string): string | undefined {
	const collapsed = pathname.replace(/\/{2,}/g, '/');
	const candidates = [pathname, collapsed, pagePath(collapsed)];
	if (!hasFileExtension(collapsed)) candidates.push(`${pagePath(collapsed)}/`);
	return candidates.map((candidate) => (Object.hasOwn(redirects, candidate) ? redirects[candidate] : undefined)).find(Boolean);
}

/** Builds the Location for a redirect. The query string of the request wins over the target's own, as in Astro. */
export function redirectLocation(target: string, requestUrl: URL): string {
	const location = new URL(target, requestUrl);
	if (location.origin !== requestUrl.origin) return location.toString();
	if (requestUrl.search) location.search = requestUrl.search;
	return `${location.pathname}${location.search}${location.hash}`;
}

async function readPointer(kv: KVNamespace, now = Date.now()): Promise<SnapshotPointer | null> {
	if (pointerMemo && pointerMemo.expires > now) return pointerMemo.value;
	const pointer = await kv.get<SnapshotPointer>(CURRENT_POINTER_KEY, { type: 'json', cacheTtl: KV_CACHE_TTL_SECONDS });
	pointerMemo = { value: pointer, expires: now + MEMO_TTL_MS };
	return pointer;
}

async function readSnapshotFiles(bucket: R2Bucket, id: string): Promise<SnapshotFiles> {
	if (filesMemo?.id === id) return filesMemo;
	const [redirects, headers] = await Promise.all([
		readJson<Record<string, string>>(bucket, redirectsKey(id), {}),
		readJson<StoredHeaders>(bucket, headersKey(id), { sets: [], paths: {} }),
	]);
	filesMemo = { id, redirects, headers };
	return filesMemo;
}

async function readJson<T>(bucket: R2Bucket, key: string, missing: T): Promise<T> {
	const object = await bucket.get(key);
	return object ? ((await object.json()) as T) : missing;
}

/**
 * Serves /media/... from the snapshot: first the exact image size the URL asks for (see storagePath), then the
 * original file, then any stored size of the same file (for example when the URL has no or other image
 * parameters). Returns null when nothing is found.
 */
async function serveMedia(bucket: R2Bucket, snapshot: SnapshotFiles, url: URL): Promise<Response | null> {
	const found = await serveUrl(bucket, snapshot, url);
	if (found) return found;

	const prefix = `${objectKey(snapshot.id, url.pathname)}?`;
	const variants = await bucket.list({ prefix, limit: 1 });
	const variant = variants.objects[0];
	return variant ? serveStored(bucket, snapshot, `${url.pathname}${variant.key.slice(prefix.length - 1)}`) : null;
}

/**
 * Serves the URL with the query parameters that change it (see storagePath), such as an image size or
 * /eksempler?side=2, or else the path without them, for example a page number the snapshot did not reach.
 */
async function serveUrl(bucket: R2Bucket, snapshot: SnapshotFiles, url: URL): Promise<Response | null> {
	const exact = storagePath(url);
	const plain = pagePath(url.pathname);
	return (await serveStored(bucket, snapshot, exact)) ?? (exact !== plain ? await serveStored(bucket, snapshot, plain) : null);
}

/** `path` is the path the file was captured under, which is also its key in headers.json. */
async function serveStored(bucket: R2Bucket, snapshot: SnapshotFiles, path: string): Promise<Response | null> {
	return serveObject(bucket, objectKey(snapshot.id, path), snapshot, path);
}

async function serveNotFound(bucket: R2Bucket, snapshot: SnapshotFiles): Promise<Response> {
	const page = await serveObject(bucket, notFoundKey(snapshot.id), snapshot, NOT_FOUND_HEADERS_PATH, 404);
	return page ?? new Response('Fant ikke siden', { status: 404, headers: fallbackHeaders(snapshot.id, PAGE_CACHE_CONTROL) });
}

async function serveObject(
	bucket: R2Bucket,
	key: string,
	snapshot: SnapshotFiles,
	headersPath: string,
	status = 200,
): Promise<Response | null> {
	const object = await bucket.get(key);
	if (!object) return null;

	const headers = new Headers(storedHeaders(snapshot.headers, headersPath));
	object.writeHttpMetadata(headers);
	headers.set('etag', object.httpEtag);
	const isPage = (headers.get('content-type') ?? '').includes('text/html');
	for (const [name, value] of fallbackHeaders(snapshot.id, isPage ? PAGE_CACHE_CONTROL : STATIC_CACHE_CONTROL)) headers.set(name, value);

	return new Response(object.body, { status, headers });
}

function storedHeaders(stored: StoredHeaders, path: string): Record<string, string> {
	const index = stored.paths[path];
	return index === undefined ? {} : (stored.sets[index] ?? {});
}

function fallbackHeaders(snapshotId: string, cacheControl: string): Headers {
	return new Headers({ 'cache-control': cacheControl, [SNAPSHOT_HEADER]: snapshotId });
}

function redirect(snapshotId: string, location: string): Response {
	const headers = fallbackHeaders(snapshotId, PAGE_CACHE_CONTROL);
	headers.set('location', location);
	return new Response(null, { status: 302, headers });
}

function unavailable(snapshotId: string): Response {
	// Never cached: the error is temporary.
	const headers = fallbackHeaders(snapshotId, 'no-store');
	headers.set('content-type', 'text/plain; charset=utf-8');
	headers.set('retry-after', '300');
	return new Response('ki.norge.no er midlertidig utilgjengelig. Prøv igjen om litt.', { status: 503, headers });
}
