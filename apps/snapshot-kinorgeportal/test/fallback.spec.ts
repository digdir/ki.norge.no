import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/index';
import { findRedirect, redirectLocation, resetFallbackMemo, SNAPSHOT_HEADER } from '../src/fallback';
import { CURRENT_POINTER_KEY, headersKey, notFoundKey, objectKey, redirectsKey } from '../src/keys';
import { groupHeaders } from '../src/snapshot';

const SITE = 'https://ki.norge.no';
const ID = '2026-11-11T08-07-50-218Z';
const PAGE_HEADERS = { 'content-security-policy': "default-src 'self'", 'strict-transport-security': 'max-age=31536000' };

async function call(path: string, init: RequestInit = {}): Promise<Response> {
	return worker.fetch(new Request(`${SITE}${path}`, init) as never, env);
}

async function clearBucket(bucket: R2Bucket) {
	const listing = await bucket.list();
	if (listing.objects.length) await bucket.delete(listing.objects.map((o) => o.key));
}

beforeEach(async () => {
	resetFallbackMemo();
	await clearBucket(env.SNAPSHOTS);
	await env.FALLBACK_KV.put(CURRENT_POINTER_KEY, JSON.stringify({ id: ID, createdAt: '' }));

	const html = { httpMetadata: { contentType: 'text/html; charset=utf-8' } };
	await env.SNAPSHOTS.put(objectKey(ID, '/'), 'forside', html);
	await env.SNAPSHOTS.put(objectKey(ID, '/artikler'), 'artikler', html);
	await env.SNAPSHOTS.put(objectKey(ID, '/artikler/en-artikkel'), 'en artikkel', html);
	await env.SNAPSHOTS.put(objectKey(ID, '/eksempler'), 'eksempler side 1', html);
	await env.SNAPSHOTS.put(objectKey(ID, '/eksempler?side=2'), 'eksempler side 2', html);
	await env.SNAPSHOTS.put(objectKey(ID, '/_astro/app.js'), 'js', { httpMetadata: { contentType: 'text/javascript' } });
	await env.SNAPSHOTS.put(notFoundKey(ID), 'fant ikke siden', html);
	await env.SNAPSHOTS.put(
		redirectsKey(ID),
		JSON.stringify({
			'/gammel': '/artikler',
			'/ekstern': 'https://www.digdir.no/',
		}),
	);
	await env.SNAPSHOTS.put(
		headersKey(ID),
		JSON.stringify(
			groupHeaders({
				'/': PAGE_HEADERS,
				'/artikler': PAGE_HEADERS,
				'/artikler/en-artikkel': PAGE_HEADERS,
				'404': PAGE_HEADERS,
				'/media/abc/bilde.png?format=webp&width=400': { 'x-content-type-options': 'nosniff' },
			}),
		),
	);
	const png = { httpMetadata: { contentType: 'image/png' } };
	await env.SNAPSHOTS.put(objectKey(ID, '/media/abc/bilde.png?format=webp&width=400'), 'webp 400', png);
	await env.SNAPSHOTS.put(objectKey(ID, '/media/abc/bilde.png?format=webp&width=800'), 'webp 800', png);
	await env.SNAPSHOTS.put(objectKey(ID, '/media/org/original.svg'), 'original', { httpMetadata: { contentType: 'image/svg+xml' } });
	await env.SNAPSHOTS.put(objectKey(ID, '/media/doc/veiledning.pdf'), 'pdf', { httpMetadata: { contentType: 'application/pdf' } });
});

describe('serving from the snapshot', () => {
	it('serves pages with the snapshot id and the headers the frontend sent', async () => {
		const response = await call('/artikler/en-artikkel?fra=meny');

		expect(response.status).toBe(200);
		expect(await response.text()).toBe('en artikkel');
		expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
		expect(response.headers.get('cache-control')).toBe('public, s-maxage=3600, max-age=0, must-revalidate');
		expect(response.headers.get('content-security-policy')).toBe("default-src 'self'");
		expect(response.headers.get('strict-transport-security')).toBe('max-age=31536000');
		expect(response.headers.get(SNAPSHOT_HEADER)).toBe(ID);
	});

	it('serves the front page and pages asked for with a trailing slash', async () => {
		expect(await (await call('/')).text()).toBe('forside');
		const withSlash = await call('/artikler/');
		expect(withSlash.status).toBe(200);
		expect(await withSlash.text()).toBe('artikler');
	});

	it('lets the browser keep static files for a short while', async () => {
		const response = await call('/_astro/app.js');
		expect(await response.text()).toBe('js');
		expect(response.headers.get('cache-control')).toBe('public, s-maxage=3600, max-age=300');
	});

	it('serves each page of the eksempler list, and the first page for a page number it does not have', async () => {
		expect(await (await call('/eksempler?side=2&fra=meny')).text()).toBe('eksempler side 2');
		expect(await (await call('/eksempler/?side=2')).text()).toBe('eksempler side 2');
		expect(await (await call('/eksempler')).text()).toBe('eksempler side 1');
		expect(await (await call('/eksempler?side=9')).text()).toBe('eksempler side 1');
	});

	it('redirects like the live site, keeping the query string', async () => {
		const response = await call('/gammel/?a=1');
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe('/artikler?a=1');
	});

	it('redirects to other sites as-is', async () => {
		const response = await call('/ekstern?a=1');
		expect(response.headers.get('location')).toBe('https://www.digdir.no/');
	});

	it('serves the 404 page with its headers for paths that are not in the snapshot', async () => {
		const response = await call('/finnes-ikke');
		expect(response.status).toBe(404);
		expect(await response.text()).toBe('fant ikke siden');
		expect(response.headers.get('content-security-policy')).toBe("default-src 'self'");
	});

	it('serves the image size the page asks for, ignoring cache busters and parameter order', async () => {
		const response = await call('/media/abc/bilde.png?width=400&format=webp&t=123');
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get(SNAPSHOT_HEADER)).toBe(ID);
		expect(await response.text()).toBe('webp 400');

		expect(await (await call('/media/abc/bilde.png?format=webp&width=800')).text()).toBe('webp 800');
	});

	it('serves the original, or else another stored size, when the exact size is missing', async () => {
		expect(await (await call('/media/org/original.svg?width=100')).text()).toBe('original');
		expect(await (await call('/media/doc/veiledning.pdf?t=1')).text()).toBe('pdf');

		const other = await call('/media/abc/bilde.png?width=50');
		expect(other.status).toBe(200);
		expect(['webp 400', 'webp 800']).toContain(await other.text());
	});

	it('answers missing media with the 404 page', async () => {
		const response = await call('/media/finnes/ikke.png');
		expect(response.status).toBe(404);
		expect(await response.text()).toBe('fant ikke siden');
	});

	it('answers posts with 503 that is never cached', async () => {
		const response = await call('/artikler', { method: 'POST', body: 'x' });
		expect(response.status).toBe(503);
		expect(response.headers.get('retry-after')).toBe('300');
		expect(response.headers.get('cache-control')).toBe('no-store');
	});

	it('answers 503 when there is no current snapshot', async () => {
		await env.FALLBACK_KV.delete(CURRENT_POINTER_KEY);
		const response = await call('/artikler');
		expect(response.status).toBe(503);
		expect(response.headers.get(SNAPSHOT_HEADER)).toBe('none');
	});
});

describe('fallback helpers', () => {
	it('finds redirects stored with or without trailing or repeated slashes', () => {
		const redirects = { '/a': '/x', '/b/': '/y', '/c//d': '/z' };
		expect(findRedirect(redirects, '/a/')).toBe('/x');
		expect(findRedirect(redirects, '/b')).toBe('/y');
		expect(findRedirect(redirects, '/c//d')).toBe('/z');
		expect(findRedirect(redirects, '/e')).toBeUndefined();
		expect(findRedirect(redirects, '/toString')).toBeUndefined();
	});

	it('builds redirect locations like Astro', () => {
		const url = new URL(`${SITE}/gammel?q=1`);
		expect(redirectLocation('/ny?old=1', url)).toBe('/ny?q=1');
		expect(redirectLocation('/fil.pdf', url)).toBe('/fil.pdf?q=1');
		expect(redirectLocation(`${SITE}/ny`, url)).toBe('/ny?q=1');
		expect(redirectLocation('/ny?x=1', new URL(`${SITE}/gammel`))).toBe('/ny?x=1');
	});
});
