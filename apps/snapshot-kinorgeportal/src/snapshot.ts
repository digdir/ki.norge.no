import { extractAssetPaths, extractScriptAssetPaths } from './assets';
import { NOT_FOUND_PROBE } from './extra-paths';
import {
	CURRENT_POINTER_KEY,
	headersKey,
	manifestKey,
	NOT_FOUND_HEADERS_PATH,
	notFoundKey,
	objectKey,
	pagePath,
	promotedKey,
	redirectsKey,
	REPLAYED_HEADERS,
	SNAPSHOT_PREFIX,
	snapshotRoot,
	TEST_SNAPSHOT_ID_PREFIX,
	type SnapshotManifest,
	type SnapshotPointer,
	type StoredHeaders,
	type UnlistedLink,
	unlistedKey,
} from './keys';
import { extractPageLinks } from './links';
import { fileExtension } from './paths';
import { parseSitemapPaths } from './sitemap';

/** The parts of the environment the snapshot logic needs. Kept small so tests can pass fakes. */
export type SnapshotDeps = {
	origin: Pick<Fetcher, 'fetch'>;
	bucket: R2Bucket;
	kv: KVNamespace;
	siteOrigin: string;
};

export type CaptureResult = {
	stored: number;
	redirects: Record<string, string>;
	failed: { path: string; status: number | string }[];
	/** Static files referenced by the captured HTML/CSS. Captured in a later step. */
	assetPaths: string[];
	/**
	 * Internal page links found in captured HTML that are not in `knownPaths`, mapped to the page they were found on.
	 * Filtered here so the step result stays small (Workflows persists every step result).
	 */
	unknownLinks: Record<string, string>;
	/** Optional paths (see CaptureOptions.optionalPaths) that answered 404. */
	unavailable: string[];
	/** The REPLAYED_HEADERS of each stored path, written to headers.json with the manifest. */
	headers: Record<string, Record<string, string>>;
};

export type CaptureOptions = {
	/** Page links to these paths are not reported in unknownLinks. */
	knownPaths?: ReadonlySet<string>;
	/** A 404 for these paths is reported in `unavailable` instead of `failed` (for example /llms.txt). */
	optionalPaths?: ReadonlySet<string>;
};

/** Unlisted links shown in the manifest. The count is always complete, and unlisted.json has the full list. */
export const MAX_UNLISTED_SAMPLE = 50;

const USER_AGENT = 'snapshot-kinorgeportal';

/** Max pages in a test run. A larger test is just a normal run. */
export const MAX_TEST_PAGES = 500;

/**
 * Reads the optional test parameters of a run. Returns null for a normal (full) run.
 * Throws with a readable message for invalid input, so the run stops before touching anything.
 */
export function parseTestSelection(params: { limit?: unknown; paths?: unknown } | undefined): { limit?: number; paths?: string[] } | null {
	const limit = params?.limit;
	const paths = params?.paths;

	if (limit === undefined && paths === undefined) return null;
	if (limit !== undefined && paths !== undefined) throw new Error('Use either "limit" or "paths", not both');

	if (limit !== undefined) {
		if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_TEST_PAGES) {
			throw new Error(`"limit" must be a whole number from 1 to ${MAX_TEST_PAGES}`);
		}
		return { limit };
	}

	if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_TEST_PAGES) {
		throw new Error(`"paths" must be a list of 1 to ${MAX_TEST_PAGES} paths`);
	}
	for (const path of paths) {
		if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
			throw new Error(`"paths" must contain site paths starting with "/", got ${JSON.stringify(path)}`);
		}
	}
	return { paths: [...new Set((paths as string[]).map(pagePath))] };
}

export async function readSitemapPaths(deps: SnapshotDeps): Promise<string[]> {
	const response = await fetchFromOrigin(deps, '/sitemap.xml');
	if (!response.ok) {
		throw new Error(`sitemap.xml returned ${response.status}`);
	}

	const paths = parseSitemapPaths(await response.text());
	if (paths.length === 0) {
		throw new Error('sitemap.xml contained no URLs');
	}
	return paths;
}

/**
 * Fetches each path from Astro and stores successful responses in R2.
 * Per-path failures are recorded instead of thrown, so a workflow retry of the batch does not
 * hide which paths failed, and a few broken pages do not stop the snapshot.
 */
export async function capturePaths(
	deps: SnapshotDeps,
	snapshotId: string,
	paths: string[],
	concurrency: number,
	{ knownPaths = new Set(), optionalPaths = new Set() }: CaptureOptions = {},
): Promise<CaptureResult> {
	const result = emptyCaptureResult();
	const assetPaths = new Set<string>();

	await forEachWithLimit(paths, concurrency, async (path) => {
		const outcome = await capturePath(deps, snapshotId, path, optionalPaths.has(path));
		recordOutcome(result, path, outcome, assetPaths, knownPaths);
	});

	result.assetPaths = [...assetPaths];
	return result;
}

export function emptyCaptureResult(): CaptureResult {
	return { stored: 0, redirects: {}, failed: [], assetPaths: [], unknownLinks: {}, unavailable: [], headers: {} };
}

type PathOutcome =
	| { kind: 'stored'; found: ScannedReferences; headers: Record<string, string> }
	| { kind: 'redirect'; target: string }
	| { kind: 'unavailable' }
	| { kind: 'failed'; status: number | string }
	| { kind: 'ignored' };

type ScannedReferences = { assetPaths: string[]; pageLinks: string[] };

async function capturePath(deps: SnapshotDeps, snapshotId: string, path: string, optional: boolean): Promise<PathOutcome> {
	try {
		const response = await fetchFromOrigin(deps, path);
		const notStored = outcomeWithoutStoring(response, path, optional, deps.siteOrigin);
		if (notStored) {
			await response.body?.cancel();
			return notStored;
		}
		return await storeResponse(deps, snapshotId, path, response);
	} catch (error) {
		return { kind: 'failed', status: errorMessage(error) };
	}
}

/** The outcome for a response that is not stored, or null when it should be stored. */
function outcomeWithoutStoring(response: Response, path: string, optional: boolean, siteOrigin: string): PathOutcome | null {
	if (response.status >= 300 && response.status < 400) {
		const location = response.headers.get('location');
		return location ? { kind: 'redirect', target: toRedirectTarget(location, path, siteOrigin) } : { kind: 'ignored' };
	}
	if (response.status === 404 && optional) return { kind: 'unavailable' };
	if (response.status !== 200) return { kind: 'failed', status: response.status };
	// The frontend renders a page without its CMS content when the CMS fetch fails, and marks it no-store. Stored, it
	// would replace the good page in the next snapshot.
	if (/\b(no-store|private)\b/i.test(response.headers.get('cache-control') ?? '')) {
		return { kind: 'failed', status: 'not cacheable (no-store)' };
	}

	const declaredLength = Number(response.headers.get('content-length') ?? 0);
	if (declaredLength > MAX_FILE_BYTES) return { kind: 'failed', status: `too large (${declaredLength} bytes)` };
	return null;
}

async function storeResponse(deps: SnapshotDeps, snapshotId: string, path: string, response: Response): Promise<PathOutcome> {
	const contentType = contentTypeFor(path, response.headers.get('content-type'));
	const key = objectKey(snapshotId, path);
	const options = { httpMetadata: { contentType }, customMetadata: { capturedAt: new Date().toISOString() } };

	const headers = replayedHeaders(response);
	const length = streamableLength(response);
	if (!isScanned(contentType) && length !== null && response.body) {
		await streamToBucket(deps.bucket, key, response.body, length, options);
		return { kind: 'stored', found: { assetPaths: [], pageLinks: [] }, headers };
	}

	const body = await readBody(response, MAX_BUFFERED_BYTES);
	const found = scanBody(deps, path, contentType, body);
	await deps.bucket.put(key, body, options);
	return { kind: 'stored', found, headers };
}

function replayedHeaders(response: Response): Record<string, string> {
	const headers: Record<string, string> = {};
	for (const name of REPLAYED_HEADERS) {
		const value = response.headers.get(name);
		if (value) headers[name] = value;
	}
	return headers;
}

/**
 * Streamed, so a batch of large media files does not have to fit in the Worker's memory. R2 needs the length up
 * front, which FixedLengthStream gives it.
 */
async function streamToBucket(bucket: R2Bucket, key: string, body: ReadableStream, length: number, options: R2PutOptions): Promise<void> {
	const { readable, writable } = new FixedLengthStream(length);
	const [, stored] = await Promise.all([body.pipeTo(writable), bucket.put(key, readable, options)]);
	if (!stored) throw new Error('R2 did not store the file');
}

function recordOutcome(
	result: CaptureResult,
	path: string,
	outcome: PathOutcome,
	assetPaths: Set<string>,
	knownPaths: ReadonlySet<string>,
): void {
	switch (outcome.kind) {
		case 'stored':
			result.stored++;
			result.headers[path] = outcome.headers;
			outcome.found.assetPaths.forEach((assetPath) => assetPaths.add(assetPath));
			addUnknownLinks(result.unknownLinks, outcome.found.pageLinks, path, knownPaths);
			return;
		case 'redirect':
			result.redirects[path] = outcome.target;
			return;
		case 'unavailable':
			result.unavailable.push(path);
			return;
		case 'failed':
			result.failed.push({ path, status: outcome.status });
			return;
	}
}

function addUnknownLinks(into: Record<string, string>, links: string[], linkedFrom: string, knownPaths: ReadonlySet<string>): void {
	for (const link of links) {
		if (!knownPaths.has(link)) into[link] ??= linkedFrom;
	}
}

export type NotFoundResult = Pick<CaptureResult, 'stored' | 'failed' | 'assetPaths' | 'headers'>;

/**
 * Stores the site's 404 page (see NOT_FOUND_PROBE). The frontend answers an unknown path with status 404 and its
 * 404 page, so 404 is the expected status here; anything else is a failure.
 */
export async function captureNotFoundPage(deps: SnapshotDeps, snapshotId: string): Promise<NotFoundResult> {
	const result: NotFoundResult = { stored: 0, failed: [], assetPaths: [], headers: {} };
	try {
		const response = await fetchFromOrigin(deps, NOT_FOUND_PROBE);
		const contentType = response.headers.get('content-type') ?? '';
		if (response.status !== 404 || !contentType.includes('text/html')) {
			await response.body?.cancel();
			result.failed.push({ path: NOT_FOUND_PROBE, status: `expected 404 page, got ${response.status} ${contentType}`.trim() });
			return result;
		}

		const body = await readBody(response, MAX_BUFFERED_BYTES);
		result.assetPaths = scanBody(deps, NOT_FOUND_PROBE, contentType, body).assetPaths;
		await deps.bucket.put(notFoundKey(snapshotId), body, {
			httpMetadata: { contentType },
			customMetadata: { capturedAt: new Date().toISOString() },
		});
		result.headers[NOT_FOUND_HEADERS_PATH] = replayedHeaders(response);
		result.stored = 1;
	} catch (error) {
		result.failed.push({ path: NOT_FOUND_PROBE, status: errorMessage(error) });
	}
	return result;
}

/**
 * Links that point at neither a known page nor a known redirect, sorted by path.
 * `links` maps each link to the page it was found on (from CaptureResult.unknownLinks).
 */
export function findUnlistedLinks(
	links: Record<string, string>,
	knownPaths: ReadonlySet<string>,
	redirects: Record<string, string>,
): UnlistedLink[] {
	return Object.entries(links)
		.filter(([path]) => !knownPaths.has(path) && !(path in redirects))
		.map(([path, linkedFrom]) => ({ path, linkedFrom }))
		.sort((a, b) => a.path.localeCompare(b.path));
}

export function summarizeUnlisted(unlisted: UnlistedLink[]): { count: number; sample: UnlistedLink[] } {
	return { count: unlisted.length, sample: unlisted.slice(0, MAX_UNLISTED_SAMPLE) };
}

export async function writeManifest(
	deps: SnapshotDeps,
	manifest: SnapshotManifest,
	redirects: Record<string, string>,
	unlisted: UnlistedLink[] = [],
	headers: Record<string, Record<string, string>> = {},
): Promise<void> {
	const json = { httpMetadata: { contentType: 'application/json' } };
	await deps.bucket.put(redirectsKey(manifest.id), JSON.stringify(redirects), json);
	await deps.bucket.put(headersKey(manifest.id), JSON.stringify(groupHeaders(headers)), json);
	await deps.bucket.put(unlistedKey(manifest.id), JSON.stringify(unlisted, null, 1), json);
	await deps.bucket.put(manifestKey(manifest.id), JSON.stringify(manifest, null, 2), json);
}

/** Stores each distinct set of headers once (see StoredHeaders). */
export function groupHeaders(headers: Record<string, Record<string, string>>): StoredHeaders {
	const grouped: StoredHeaders = { sets: [], paths: {} };
	const indexOf = new Map<string, number>();
	for (const [path, set] of Object.entries(headers)) {
		const key = JSON.stringify(Object.entries(set).sort());
		let index = indexOf.get(key);
		if (index === undefined) {
			index = grouped.sets.push(set) - 1;
			indexOf.set(key, index);
		}
		grouped.paths[path] = index;
	}
	return grouped;
}

/**
 * A sitemap this much smaller than the current snapshot's is taken as a degraded frontend, not as removed content.
 * The frontend lists only its static routes when it cannot read the CMS, and every listed page then succeeds.
 */
export const MIN_SITEMAP_RATIO = 0.8;

/**
 * Returns a reason the snapshot must not be promoted, or null when it is good enough. `current` is the manifest of the
 * current snapshot, or null to skip the comparison (the first snapshot, test runs, or allowSmallerSitemap).
 */
export function validateManifest(
	manifest: SnapshotManifest,
	minSuccessRatio: number,
	current: SnapshotManifest | null = null,
): string | null {
	if (manifest.sitemapUrls === 0) return 'sitemap was empty';
	if (current && manifest.sitemapUrls < current.sitemapUrls * MIN_SITEMAP_RATIO) {
		return (
			`the sitemap has ${manifest.sitemapUrls} pages, against ${current.sitemapUrls} in the current snapshot ${current.id} ` +
			'(run with allowSmallerSitemap if content was removed)'
		);
	}
	const frontPageFailure = [...manifest.failed, ...(manifest.linked?.failed ?? [])].find((failure) => failure.path === '/');
	if (frontPageFailure) return `the front page failed (${frontPageFailure.status})`;

	const expected = manifest.sitemapUrls + (manifest.extraPaths ?? 0) - (manifest.unavailable?.length ?? 0);
	const pageRatio = manifest.pages / expected;
	if (pageRatio < minSuccessRatio) {
		return `only ${manifest.pages} of ${expected} listed pages were stored (${(pageRatio * 100).toFixed(1)}%)`;
	}

	// Astro's CSS and JavaScript. Without them every page is broken, so no share of them may be missing. A deploy
	// during the run is enough: pages captured before it refer to files the new deploy no longer has.
	const missingBuildFiles = manifest.failed.filter((failure) => failure.path.startsWith(ASTRO_BUILD_PREFIX));
	if (missingBuildFiles.length > 0) {
		const sample = missingBuildFiles.slice(0, 3).map((failure) => `${failure.path} (${failure.status})`);
		return `${missingBuildFiles.length} of Astro's CSS and JavaScript files are missing: ${sample.join(', ')}`;
	}
	return null;
}

const ASTRO_BUILD_PREFIX = '/_astro/';

/**
 * Makes the snapshot current, unless a newer one already is (two runs overlapped and this one finished last).
 * Returns whether snapshot:current was moved.
 */
export async function promoteSnapshot(deps: SnapshotDeps, pointer: SnapshotPointer): Promise<boolean> {
	await deps.bucket.put(promotedKey(pointer.id), '');
	const current = await readCurrentPointer(deps.kv);
	if (current && current.id > pointer.id) return false;
	await deps.kv.put(CURRENT_POINTER_KEY, JSON.stringify(pointer));
	return true;
}

export async function readCurrentPointer(kv: KVNamespace): Promise<SnapshotPointer | null> {
	return kv.get<SnapshotPointer>(CURRENT_POINTER_KEY, 'json');
}

export async function readCurrentManifest(deps: SnapshotDeps): Promise<SnapshotManifest | null> {
	const pointer = await readCurrentPointer(deps.kv);
	const object = pointer ? await deps.bucket.get(manifestKey(pointer.id)) : null;
	return object ? ((await object.json()) as SnapshotManifest) : null;
}

/**
 * Deletes old snapshots, keeping the newest `keep` promoted snapshots and always the one `snapshot:current` points to.
 * Snapshots that were never promoted (failed validation, or the run failed) are deleted once they are older than the
 * current one. Newer ones may belong to a run that is still going. Returns the ids that were deleted.
 */
export async function cleanupSnapshots(deps: SnapshotDeps, keep: number): Promise<string[]> {
	const current = await readCurrentPointer(deps.kv);
	// Test runs are left alone: they must not push real snapshots out of the "keep" window.
	const ids = (await listSnapshotIds(deps.bucket)).filter((id) => !id.startsWith(TEST_SNAPSHOT_ID_PREFIX));
	const promoted = new Set<string>();
	for (const id of ids) {
		if (await deps.bucket.head(promotedKey(id))) promoted.add(id);
	}

	// Ids are ISO timestamps, so lexical order is chronological.
	const newestFirst = ids.sort().reverse();
	const kept = new Set(newestFirst.filter((id) => promoted.has(id)).slice(0, keep));
	const toDelete = newestFirst.filter(
		(id) => id !== current?.id && !kept.has(id) && (promoted.has(id) || (current !== null && id < current.id)),
	);

	for (const id of toDelete) {
		await deletePrefix(deps.bucket, snapshotRoot(id));
	}
	return toDelete;
}

async function listSnapshotIds(bucket: R2Bucket): Promise<string[]> {
	const ids: string[] = [];
	let cursor: string | undefined;

	do {
		const listing = await bucket.list({ prefix: SNAPSHOT_PREFIX, delimiter: '/', cursor });
		for (const prefix of listing.delimitedPrefixes) {
			ids.push(prefix.slice(SNAPSHOT_PREFIX.length).replace(/\/$/, ''));
		}
		cursor = listing.truncated ? listing.cursor : undefined;
	} while (cursor);

	return ids;
}

async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<void> {
	let cursor: string | undefined;

	do {
		const listing = await bucket.list({ prefix, cursor, limit: 1000 });
		if (listing.objects.length > 0) {
			await bucket.delete(listing.objects.map((object) => object.key));
		}
		cursor = listing.truncated ? listing.cursor : undefined;
	} while (cursor);
}

/**
 * The frontend may answer with an absolute Location (https://ki.norge.no/ny). Same-site targets are stored as a
 * path, so redirects.json does not depend on the hostname the snapshot was taken from. Other sites are kept as-is.
 */
export function toRedirectTarget(location: string, fromPath: string, siteOrigin: string): string {
	let url: URL;
	try {
		url = new URL(location, new URL(fromPath, siteOrigin));
	} catch {
		return location;
	}
	return url.origin === new URL(siteOrigin).origin ? `${url.pathname}${url.search}${url.hash}` : url.toString();
}

/** Files larger than this are not stored. A large video would only be reported in `failed`. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/**
 * Files that are read into memory (HTML, CSS and JavaScript, which are searched for links, and files without a usable
 * content-length) must be smaller than this. CONCURRENCY of them at once must fit in the Worker's 128 MB.
 */
export const MAX_BUFFERED_BYTES = 10 * 1024 * 1024;

function isScanned(contentType: string): boolean {
	return contentType.includes('text/html') || contentType.includes('javascript') || contentType.includes('text/css');
}

/**
 * The length of the body, or null when it is unknown. With a content-encoding, content-length is the length of the
 * encoded body, not of what the stream gives.
 */
function streamableLength(response: Response): number | null {
	const encoding = response.headers.get('content-encoding');
	if (encoding && encoding !== 'identity') return null;
	const header = response.headers.get('content-length');
	const length = header === null ? NaN : Number(header);
	return Number.isSafeInteger(length) && length > 0 ? length : null;
}

async function readBody(response: Response, limit: number): Promise<ArrayBuffer> {
	if (!response.body) return new ArrayBuffer(0);
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > limit) {
			await reader.cancel();
			throw new Error(`too large (over ${limit} bytes)`);
		}
		chunks.push(value);
	}
	const body = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		body.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return body.buffer;
}

const CONTENT_TYPES: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	svg: 'image/svg+xml',
	ico: 'image/x-icon',
	pdf: 'application/pdf',
	doc: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	xls: 'application/vnd.ms-excel',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	ppt: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	txt: 'text/plain; charset=utf-8',
	csv: 'text/csv; charset=utf-8',
	mp4: 'video/mp4',
	woff: 'font/woff',
	woff2: 'font/woff2',
};

/**
 * The content type stored with a file. Uses the origin's header, unless it is missing or only says
 * application/octet-stream; then the file extension decides, so images and PDFs open in the browser.
 */
export function contentTypeFor(path: string, header: string | null): string {
	if (header && !header.toLowerCase().startsWith('application/octet-stream')) return header;
	const extension = fileExtension(path);
	return (extension && CONTENT_TYPES[extension]) || header || 'application/octet-stream';
}

/** Finds asset references (HTML, CSS and JavaScript) and page links (HTML only) in a captured response. */
function scanBody(deps: SnapshotDeps, path: string, contentType: string, body: ArrayBuffer): ScannedReferences {
	if (!isScanned(contentType)) return { assetPaths: [], pageLinks: [] };
	const isHtml = contentType.includes('text/html');
	const isScript = contentType.includes('javascript');

	const text = new TextDecoder().decode(body);
	const pageUrl = new URL(path, deps.siteOrigin).toString();
	if (isScript) return { assetPaths: extractScriptAssetPaths(text, pageUrl, deps.siteOrigin), pageLinks: [] };
	return {
		assetPaths: extractAssetPaths(text, pageUrl, deps.siteOrigin),
		pageLinks: isHtml ? extractPageLinks(text, pageUrl, deps.siteOrigin) : [],
	};
}

/**
 * Calls Astro directly through the service binding, so the snapshot never reads from (or fills) the edge cache.
 * Redirects are not followed: they are recorded in redirects.json instead.
 */
function fetchFromOrigin(deps: SnapshotDeps, path: string): Promise<Response> {
	return deps.origin.fetch(
		new Request(new URL(path, deps.siteOrigin), {
			redirect: 'manual',
			headers: { 'user-agent': USER_AGENT },
		}),
	);
}

async function forEachWithLimit<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
	let next = 0;
	const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
		while (next < items.length) {
			await task(items[next++]);
		}
	});
	await Promise.all(workers);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function chunk<T>(items: T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
	return chunks;
}
