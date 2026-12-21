import { env, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { CURRENT_POINTER_KEY, headersKey, manifestKey, objectKey, unlistedKey, type SnapshotManifest, type StoredHeaders } from '../src/keys';
import { SnapshotWorkflow, type SnapshotParams } from '../src/workflow';

const SITE = 'https://ki.norge.no';
const CSP = "default-src 'self'";

const html = (body: string, status = 200, cacheControl = 'public, s-maxage=600, max-age=0, must-revalidate') =>
	new Response(`<html><body>${body}</body></html>`, {
		status,
		headers: { 'content-type': 'text/html', 'cache-control': cacheControl, 'content-security-policy': CSP },
	});
const file = (contentType: string, body = 'x') =>
	new Response(body, { headers: { 'content-type': contentType, 'content-length': String(body.length) } });

const SITEMAP = () =>
	new Response(['/', '/a', '/b', '/c', '/d'].map((path) => `<url><loc>${SITE}${path}</loc></url>`).join(''), {
		headers: { 'content-type': 'application/xml' },
	});

const SITE_ROUTES: Record<string, (url: URL) => Response> = {
	'/sitemap.xml': SITEMAP,
	'/': () =>
		html(
			'<link href="/_astro/site.css" rel="stylesheet"><img src="/media/x.png?width=10&amp;format=webp">' +
				'<a href="/a">a</a><a href="/linked1?fra=meny">1</a><a href="/linked2">2</a><a href="/linked3/">3</a>',
		),
	'/a': () => html('<a href="/old">old</a>'),
	'/b': () => html('<a href="/linked1">1</a>'),
	'/c': () => new Response('error', { status: 500 }),
	// A listing page rendered while the CMS fetch failed.
	'/d': () => html('', 200, 'private, no-store'),
	'/robots.txt': () => file('text/plain'),
	'/old': () => new Response(null, { status: 301, headers: { location: `${SITE}/new` } }),
	'/new': () => html('new'),
	'/linked1': () => html('<a href="/level2">2</a>'),
	'/linked3': () => html('3'),
	'/level2': () => html('<a href="/level3">3</a>'),
	'/_astro/site.css': () => file('text/css', 'body{background:url(/fonts/f.woff2)}'),
	'/fonts/f.woff2': () => file('font/woff2'),
	'/media/x.png': () => file('image/png'),
	// A list split into pages on the server, as "Alle eksempler" is.
	'/eksempler': (url) =>
		html(`side ${url.searchParams.get('side') ?? 1} <a href="/eksempler?side=2#alle">2</a> <a href="/eksempler/?side=3&amp;fra=meny">3</a>`),
};

/** The frontend answers unknown paths with the 404 page. */
const frontend = {
	fetch: async (input: RequestInfo | URL) => {
		const url = new URL(input instanceof Request ? input.url : input.toString());
		return SITE_ROUTES[url.pathname]?.(url) ?? html('<link href="/_astro/site.css" rel="stylesheet">Fant ikke siden', 404);
	},
} as unknown as Fetcher;

/** Runs each step once, and passes its result through structuredClone, as Workflows persists it. */
function fakeStep(names: string[]) {
	return {
		do: async (name: string, configOrCallback: unknown, callback?: () => Promise<unknown>) => {
			names.push(name);
			const run = (callback ?? configOrCallback) as () => Promise<unknown>;
			return structuredClone(await run());
		},
	} as unknown as WorkflowStep;
}

async function runWorkflow(payload: SnapshotParams, overrides: Partial<Env> = {}) {
	const workflowEnv = {
		...env,
		SITE_ORIGIN: SITE,
		BATCH_SIZE: '2',
		LINKED_PAGES_LIMIT: '5',
		MIN_SUCCESS_RATIO: '0.6',
		FRONTEND: frontend,
		...overrides,
	} as Env;
	// The runtime only constructs a WorkflowEntrypoint itself, so run() is called on its prototype with env set.
	const workflow: SnapshotWorkflow = Object.assign(Object.create(SnapshotWorkflow.prototype), { env: workflowEnv });
	const steps: string[] = [];
	const event = { payload, timestamp: new Date(), instanceId: 'test' } as WorkflowEvent<SnapshotParams>;
	const result = await workflow.run(event, fakeStep(steps));
	return { result, steps };
}

async function readJson<T>(key: string): Promise<T> {
	return (await (await env.SNAPSHOTS.get(key))!.json()) as T;
}

describe('SnapshotWorkflow', () => {
	beforeEach(async () => {
		const listing = await env.SNAPSHOTS.list();
		if (listing.objects.length) await env.SNAPSHOTS.delete(listing.objects.map((object) => object.key));
		await env.FALLBACK_KV.delete(CURRENT_POINTER_KEY);
	});

	it('captures listed pages, linked pages within the limit, the 404 page and assets, and promotes the snapshot', async () => {
		const { result, steps } = await runWorkflow({ trigger: 'manual' });

		expect(steps).toEqual([
			'create snapshot id',
			'read sitemap',
			...Array.from({ length: 5 }, (_, index) => `pages ${index + 1}`),
			'linked round 1 batch 1',
			'linked round 1 batch 2',
			'linked round 2 batch 1',
			'404 page',
			'assets round 1 batch 1',
			'assets round 2 batch 1',
			'write manifest',
			'validate',
			'promote',
			'cleanup old snapshots',
		]);

		const manifest = await readJson<SnapshotManifest>(manifestKey(result.id));
		expect(manifest).toMatchObject({
			test: false,
			trigger: 'manual',
			sitemapUrls: 5,
			extraPaths: 5,
			pages: 5,
			notFoundPages: 1,
			assets: 3,
			redirects: 1,
			failed: [
				{ path: '/c', status: 500 },
				{ path: '/d', status: 'not cacheable (no-store)' },
			],
			linked: { rounds: 2, candidates: 6, skipped: 2, stored: 3, redirects: 1, failed: [{ path: '/linked2', status: 404 }] },
			unlisted: {
				count: 2,
				sample: [
					{ path: '/level3', linkedFrom: '/level2' },
					{ path: '/new', linkedFrom: '/old' },
				],
			},
		});
		expect(manifest.unavailable).toHaveLength(3);
		expect(manifest.unavailable).not.toContain('/robots.txt');
		expect(await readJson(unlistedKey(result.id))).toEqual(manifest.unlisted?.sample);

		const headers = await readJson<StoredHeaders>(headersKey(result.id));
		expect(headers.sets[headers.paths['/']]).toEqual({ 'content-security-policy': CSP });
		expect(headers.sets[headers.paths['404']]).toEqual({ 'content-security-policy': CSP });
		expect(headers.paths['/media/x.png?format=webp&width=10']).toBeDefined();

		expect(result).toMatchObject({ test: false, pages: 5, assets: 3, failed: 2, linked: 3, unlisted: 2, promoted: true, deleted: [] });
		expect(await env.FALLBACK_KV.get(CURRENT_POINTER_KEY, 'json')).toMatchObject({ id: result.id });
	});

	it('captures each page of a list that is split into pages on the server', async () => {
		const { result } = await runWorkflow({ trigger: 'manual', paths: ['/eksempler'] });

		const stored = async (path: string) => (await env.SNAPSHOTS.get(objectKey(result.id, path)))?.text();
		expect(await stored('/eksempler')).toContain('side 1');
		expect(await stored('/eksempler?side=2')).toContain('side 2');
		expect(await stored('/eksempler?side=3')).toContain('side 3');
	});

	it('does not promote a test run', async () => {
		const { result, steps } = await runWorkflow({ trigger: 'manual', paths: ['/', '/a/'] });

		expect(steps).not.toContain('promote');
		expect(result).toMatchObject({ test: true, pages: 2, promoted: false });
		expect(result.id.startsWith('test-')).toBe(true);
		expect(await env.FALLBACK_KV.get(CURRENT_POINTER_KEY)).toBeNull();
	});

	it('does not replace the current snapshot when the sitemap shrank, unless asked to', async () => {
		const { result: first } = await runWorkflow({ trigger: 'manual' });
		SITE_ROUTES['/sitemap.xml'] = () => new Response(`<url><loc>${SITE}/</loc></url>`, { headers: { 'content-type': 'application/xml' } });
		try {
			await expect(runWorkflow({ trigger: 'manual' })).rejects.toThrow('the sitemap has 1 pages, against 5');
			expect(await env.FALLBACK_KV.get(CURRENT_POINTER_KEY, 'json')).toMatchObject({ id: first.id });

			const { result: forced } = await runWorkflow({ trigger: 'manual', allowSmallerSitemap: true });
			expect(forced).toMatchObject({ promoted: true });
		} finally {
			SITE_ROUTES['/sitemap.xml'] = SITEMAP;
		}
	});

	it('stops without promoting when too few pages were stored, such as while the CMS is down', async () => {
		await expect(runWorkflow({ trigger: 'manual' }, { MIN_SUCCESS_RATIO: '0.98' })).rejects.toThrow(
			'not promoted: only 5 of 7 listed pages were stored',
		);
		expect(await env.FALLBACK_KV.get(CURRENT_POINTER_KEY)).toBeNull();
	});
});
