import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extractAssetPaths, extractScriptAssetPaths } from '../src/assets';
import {
	CURRENT_POINTER_KEY,
	createSnapshotId,
	headersKey,
	notFoundKey,
	objectKey,
	pagePath,
	promotedKey,
	storagePath,
	unlistedKey,
	type SnapshotManifest,
} from '../src/keys';
import { extractPageLinks } from '../src/links';
import { parseSitemapPaths } from '../src/sitemap';
import {
	captureNotFoundPage,
	capturePaths,
	cleanupSnapshots,
	contentTypeFor,
	MAX_BUFFERED_BYTES,
	MAX_FILE_BYTES,
	findUnlistedLinks,
	groupHeaders,
	parseTestSelection,
	promoteSnapshot,
	readSitemapPaths,
	summarizeUnlisted,
	toRedirectTarget,
	validateManifest,
	writeManifest,
	type SnapshotDeps,
} from '../src/snapshot';

const SITE = 'https://ki.norge.no';

function fakeOrigin(routes: Record<string, () => Response>) {
	const fetch = vi.fn(async (input: RequestInfo | URL) => {
		const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
		const route = routes[path];
		if (!route) return new Response('not found', { status: 404 });
		return route();
	});
	return { fetch } as unknown as Pick<Fetcher, 'fetch'> & { fetch: typeof fetch };
}

function deps(origin: Pick<Fetcher, 'fetch'>): SnapshotDeps {
	return { origin, bucket: env.SNAPSHOTS, kv: env.FALLBACK_KV, siteOrigin: SITE };
}

async function clearBucket() {
	const listing = await env.SNAPSHOTS.list();
	if (listing.objects.length) await env.SNAPSHOTS.delete(listing.objects.map((o) => o.key));
}

describe('keys', () => {
	it('maps paths to R2 keys, with or without a trailing slash', () => {
		expect(objectKey('abc', '/')).toBe('snapshots/abc/p/index.html');
		expect(objectKey('abc', '/artikler/en-artikkel')).toBe('snapshots/abc/p/artikler/en-artikkel');
		expect(objectKey('abc', '/artikler/en-artikkel/')).toBe('snapshots/abc/p/artikler/en-artikkel');
		expect(objectKey('abc', '/vendor.css')).toBe('snapshots/abc/p/vendor.css');
	});

	it('normalizes page paths to no trailing slash', () => {
		expect(pagePath('/')).toBe('/');
		expect(pagePath('//')).toBe('/');
		expect(pagePath('/artikler/')).toBe('/artikler');
		expect(pagePath('/artikler')).toBe('/artikler');
	});

	it('creates sortable snapshot ids', () => {
		const a = createSnapshotId(new Date('2026-11-09T02:00:00Z'));
		const b = createSnapshotId(new Date('2026-11-10T02:00:00Z'));
		expect(a).toBe('2026-11-09T02-00-00-000Z');
		expect([b, a].sort()).toEqual([a, b]);
	});
});

describe('parseSitemapPaths', () => {
	it('returns unique pathnames from <loc>', () => {
		const xml = `<urlset>
			<url><loc>https://ki.norge.no/</loc></url>
			<url><loc> https://ki.norge.no/artikler </loc></url>
			<url><loc>https://ki.norge.no/veiledning/a/?q=a&amp;b=c</loc></url>
			<url><loc>https://ki.norge.no/artikler/</loc></url>
		</urlset>`;
		expect(parseSitemapPaths(xml)).toEqual(['/', '/artikler', '/veiledning/a']);
	});
});

describe('extractAssetPaths', () => {
	it('finds same-origin static files and media, and ignores pages, external and data URLs', () => {
		const html = `
			<link href="/vendor.css" rel="stylesheet"><link href="/assets/favicon/favicon.ico">
			<img src="/assets/img/a.svg" srcset="/assets/img/b.png 1x, /assets/img/c.png 2x">
			<script src="/_astro/app.123.js"></script>
			<a href="/hjelp/">Hjelp</a> <a href="https://www.digdir.no/x.css">ext</a>
			<img src="/media/abc/bilde.png"> <img src="data:image/png;base64,AAA">
			<style>.x { background: url('/assets/img/d.webp') }</style>`;

		expect(extractAssetPaths(html, `${SITE}/`, SITE).sort()).toEqual(
			[
				'/vendor.css',
				'/assets/favicon/favicon.ico',
				'/assets/img/a.svg',
				'/assets/img/b.png',
				'/assets/img/c.png',
				'/_astro/app.123.js',
				'/assets/img/d.webp',
				'/media/abc/bilde.png',
			].sort(),
		);
	});

	it('finds Umbraco media in images and links, keeping each image size', () => {
		// Markup from info.altinn.no, where Astro writes media URLs as "??rmode=max&amp;width=...".
		const html = `<img src="/media/12nlklm3/slett-fullmakt.png??rmode=max&amp;width=698&amp;height=488">
			<img src="/media/12nlklm3/slett-fullmakt.png?width=300&t=1"> <a href="/media/xyz/veiledning.pdf?t=2">PDF</a>
			<a href="/api/redirect?x=/media/a.png">api</a>`;

		expect(extractAssetPaths(html, `${SITE}/hjelp/`, SITE).sort()).toEqual(
			[
				'/media/12nlklm3/slett-fullmakt.png?height=488&rmode=max&width=698',
				'/media/12nlklm3/slett-fullmakt.png?width=300',
				'/media/xyz/veiledning.pdf',
			].sort(),
		);
	});

	it('ignores code in inline scripts, such as Astro\'s island loader', () => {
		// From real Astro HTML: `new URL(e,document.baseURI)` was read as a CSS url() and became
		// /<page>/e,document.baseURI, which then returned 404 for every page.
		const html = `<script src="/_astro/client.js"></script>
			<script>getRetryImportUrl(e){let r=new URL(e,document.baseURI);let s="/assets/x.png";}</script>
			<div style="background:url(/assets/img/y.svg)"></div>`;

		expect(extractAssetPaths(html, `${SITE}/en/`, SITE).sort()).toEqual(['/_astro/client.js', '/assets/img/y.svg']);
	});

	it('finds the files after a comment that mentions <script>, and ignores files in comments', () => {
		// From Layout.astro: the comment hid the stylesheets after it, so CSS used by only some pages was not stored.
		const html = `<!-- A <script> as the first child is not rendered -->
			<link rel="stylesheet" href="/_astro/ki-tiltak.abc.css"> <link rel="manifest" href="/manifest.webmanifest">
			<!-- <img src="/assets/img/gammel.png"> --> <script>if (a <!--b) {}</script> <img src="/assets/img/ny.png">`;

		expect(extractAssetPaths(html, `${SITE}/ki-tiltak`, SITE).sort()).toEqual(
			['/_astro/ki-tiltak.abc.css', '/manifest.webmanifest', '/assets/img/ny.png'].sort(),
		);
	});

	it('finds the JavaScript of Astro islands', () => {
		// Real Astro island markup. Without these files no React component (menu, search) works in fallback mode.
		const html = `<astro-island uid="1afKU" prefix="r1" component-url="/SiteLayout.js" component-export="default"
			renderer-url="/client.js" before-hydration-url="/hydrate.js" props="{}" ssr client="load"></astro-island>`;

		expect(extractAssetPaths(html, `${SITE}/hjelp/`, SITE).sort()).toEqual(['/SiteLayout.js', '/client.js', '/hydrate.js']);
	});

	it('ignores API calls in Astro island props', () => {
		const html = `<astro-island component-url="/SearchDialog.js" props="{&quot;url&quot;:[0,&quot;/api/search&quot;]}"></astro-island>`;

		expect(extractAssetPaths(html, `${SITE}/`, SITE)).toEqual(['/SearchDialog.js']);
	});

	it('resolves relative CSS urls against the file they appear in', () => {
		expect(extractAssetPaths('src: url(../fonts/x.woff2)', `${SITE}/assets/css/site.css`, SITE)).toEqual(['/assets/fonts/x.woff2']);
	});
});

describe('extractPageLinks', () => {
	it('finds same-origin page links and normalizes them like listed pages', () => {
		const html = `
			<a href="/artikler/">med skråstrek</a> <a class="x" href="/eksempler">uten skråstrek</a>
			<a href="relativ/side?q=1#topp">relativ</a> <a href="https://ki.norge.no/om-oss#kontakt">absolutt</a>
			<a href="/Veiledning/Stor">stor bokstav</a> <a href="/kalender?fra=meny&amp;b=c">merket lenke</a>
			<a href="/eksempler?fra=meny&amp;side=2#alle-eksempler">side 2</a>`;

		expect(extractPageLinks(html, `${SITE}/veiledning/`, SITE).sort()).toEqual(
			['/artikler', '/eksempler', '/eksempler?side=2', '/veiledning/relativ/side', '/om-oss', '/Veiledning/Stor', '/kalender'].sort(),
		);
	});

	it('ignores other sites, files, media, APIs, anchors and code', () => {
		const html = `
			<a href="https://www.digdir.no/">ekstern</a> <a href="mailto:a@b.no">e-post</a> <a href="tel:+4775006000">tlf</a>
			<a href="#innhold">anker</a> <a href="/media/abc/fil.pdf">pdf</a> <a href="/media/abc/">media</a>
			<a href="/api/search">api</a> <a href="/health">helse</a> <a href="/robots.txt">fil</a> <a href="javascript:void(0)">js</a>
			<link href="/side-fra-link/"> <script>const a = '<a href="/fra-script/">';</script>`;

		expect(extractPageLinks(html, `${SITE}/`, SITE)).toEqual([]);
	});

	it('finds links after a comment that mentions <script>', () => {
		const html = `<!-- A <script> as the first child --> <a href="/artikler">artikler</a> <script>x()</script>`;

		expect(extractPageLinks(html, `${SITE}/`, SITE)).toEqual(['/artikler']);
	});

	it('ignores links in inline scripts also when the end tag has a space, and decodes entities once', () => {
		const html = `<script>const a = '<a href="/fra-script/">';</script >
			<a href="/om-oss&#47;kontakt">kodet</a> <a href="/side?a=1&amp;#47;">dobbel</a>`;

		expect(extractPageLinks(html, `${SITE}/`, SITE).sort()).toEqual(['/om-oss/kontakt', '/side'].sort());
	});
});

describe('extractScriptAssetPaths', () => {
	it('finds imported modules and static files referenced from JavaScript', () => {
		// Shapes from an Astro build: minified static imports, a dynamic import and an image path in a string.
		const js = `import{t as a}from"./vendor.js";export{a as default};
			import"./side-effect.js";const l=()=>import("./lazy.js");
			const img="/assets/img/illustration/illustrasjon_nyhetsbrev.svg";
			const a2="https://cdn.example/x.js";const m="/media/x.png";const api="/api/x.json";const notAFile="/hjelp/";`;

		expect(extractScriptAssetPaths(js, `${SITE}/SiteLayout.js`, SITE).sort()).toEqual(
			['/vendor.js', '/side-effect.js', '/lazy.js', '/assets/img/illustration/illustrasjon_nyhetsbrev.svg', '/media/x.png'].sort(),
		);
	});

	it('resolves relative imports against the module they appear in', () => {
		expect(extractScriptAssetPaths('import"../shared/x.js"', `${SITE}/_astro/a/b.js`, SITE)).toEqual(['/_astro/shared/x.js']);
	});
});

describe('storagePath', () => {
	const path = (url: string) => storagePath(new URL(url, SITE));

	it('keeps image parameters, sorted, and drops the rest', () => {
		expect(path('/media/a/b.png??rmode=max&width=698&height=488')).toBe('/media/a/b.png?height=488&rmode=max&width=698');
		expect(path('/media/a/b.png?Width=698&t=123')).toBe('/media/a/b.png?Width=698');
		expect(path('/media/a/b.pdf?t=123')).toBe('/media/a/b.pdf');
		expect(path('/media/a/b.pdf')).toBe('/media/a/b.pdf');
	});

	it('keeps the page number of the eksempler list, and nothing else', () => {
		expect(path('/eksempler?fra=meny&side=2&t=1')).toBe('/eksempler?side=2');
		expect(path('/eksempler/?side=2')).toBe('/eksempler?side=2');
		expect(path('/eksempler/en-artikkel?side=2')).toBe('/eksempler/en-artikkel');
	});

	it('keeps no query outside /media/ and /eksempler, and drops a trailing slash', () => {
		expect(path('/artikler?width=698')).toBe('/artikler');
		expect(path('/artikler/?side=2')).toBe('/artikler');
		expect(path('/api/schema/municipalities?path=%2Fskjema%2Fx%2F&locale=nn')).toBe('/api/schema/municipalities');
	});
});

describe('contentTypeFor', () => {
	it('keeps the origin header unless it is missing or octet-stream', () => {
		expect(contentTypeFor('/hjelp/', 'text/html; charset=utf-8')).toBe('text/html; charset=utf-8');
		expect(contentTypeFor('/media/a/fil.PDF', null)).toBe('application/pdf');
		expect(contentTypeFor('/media/a/fil.docx', 'application/octet-stream')).toBe(
			'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		);
		expect(contentTypeFor('/media/a/fil.ukjent', 'application/octet-stream')).toBe('application/octet-stream');
		expect(contentTypeFor('/media/a/', null)).toBe('application/octet-stream');
		expect(contentTypeFor('/media/a/bilde.jpg?width=698', null)).toBe('image/jpeg');
	});
});

describe('readSitemapPaths', () => {
	it('fails when sitemap is unavailable, so the workflow step retries', async () => {
		const origin = fakeOrigin({ '/sitemap.xml': () => new Response('down', { status: 503 }) });
		await expect(readSitemapPaths(deps(origin))).rejects.toThrow('503');
	});
});

describe('capturePaths', () => {
	beforeEach(clearBucket);

	it('stores 200 responses, records redirects and failures, and reports referenced assets', async () => {
		const origin = fakeOrigin({
			'/': () => new Response('<link href="/vendor.css">', { headers: { 'content-type': 'text/html; charset=utf-8' } }),
			'/gammel/': () => new Response(null, { status: 301, headers: { location: `${SITE}/ny/` } }),
			'/feil/': () => new Response('error', { status: 500 }),
			'/kaster/': () => {
				throw new Error('network down');
			},
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/', '/gammel/', '/feil/', '/kaster/', '/mangler/'], 2);

		expect(result.stored).toBe(1);
		expect(result.redirects).toEqual({ '/gammel/': '/ny/' });
		expect(result.failed).toEqual(
			expect.arrayContaining([
				{ path: '/feil/', status: 500 },
				{ path: '/kaster/', status: 'network down' },
				{ path: '/mangler/', status: 404 },
			]),
		);
		expect(result.assetPaths).toEqual(['/vendor.css']);

		const stored = await env.SNAPSHOTS.get('snapshots/snap1/p/index.html');
		expect(await stored?.text()).toBe('<link href="/vendor.css">');
		expect(stored?.httpMetadata?.contentType).toBe('text/html; charset=utf-8');

		const request = origin.fetch.mock.calls[0][0] as Request;
		expect(request.redirect).toBe('manual');
	});

	it('rejects pages the frontend rendered without CMS content, which it marks no-store', async () => {
		const origin = fakeOrigin({
			'/': () => new Response('<main></main>', { headers: { 'content-type': 'text/html', 'cache-control': 'private, no-store' } }),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/'], 1);

		expect(result.stored).toBe(0);
		expect(result.failed).toEqual([{ path: '/', status: 'not cacheable (no-store)' }]);
		expect(await env.SNAPSHOTS.head(objectKey('snap1', '/'))).toBeNull();
	});

	it('keeps the security headers of each stored response, and only those', async () => {
		const origin = fakeOrigin({
			'/artikler': () =>
				new Response('<p>side</p>', {
					headers: {
						'content-type': 'text/html',
						'content-security-policy': "default-src 'self'",
						'x-content-type-options': 'nosniff',
						'set-cookie': 'preview=1',
						link: '</artikler.md>; rel="alternate"',
					},
				}),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/artikler'], 1);

		expect(result.headers).toEqual({ '/artikler': { 'content-security-policy': "default-src 'self'", 'x-content-type-options': 'nosniff' } });
	});

	it('reports page links that are not in the known paths, with the page they were found on', async () => {
		const html = (body: string) => () => new Response(body, { headers: { 'content-type': 'text/html' } });
		const origin = fakeOrigin({
			'/': html('<a href="/artikler">kjent</a><a href="/om-oss">ukjent</a>'),
			'/artikler': html('<a href="/om-oss/">ukjent igjen</a><a href="/artikler/ny">ukjent</a>'),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/', '/artikler'], 1, { knownPaths: new Set(['/', '/artikler']) });

		expect(result.unknownLinks).toEqual({ '/om-oss': '/', '/artikler/ny': '/artikler' });
	});

	it('reports the modules a captured JavaScript file imports', async () => {
		const origin = fakeOrigin({
			'/SiteLayout.js': () => new Response('import{t}from"./vendor.js";', { headers: { 'content-type': 'text/javascript' } }),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/SiteLayout.js'], 1);

		expect(result.stored).toBe(1);
		expect(result.assetPaths).toEqual(['/vendor.js']);
	});

	it('stores media with a content type from the file extension when the origin gives none', async () => {
		const origin = fakeOrigin({
			'/media/a/bilde.png': () => new Response('png', { headers: { 'content-type': 'image/png' } }),
			'/media/b/veiledning.pdf': () => new Response('pdf', { headers: { 'content-type': 'application/octet-stream' } }),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/media/a/bilde.png', '/media/b/veiledning.pdf'], 2);

		expect(result.stored).toBe(2);
		expect((await env.SNAPSHOTS.head(objectKey('snap1', '/media/a/bilde.png')))?.httpMetadata?.contentType).toBe('image/png');
		expect((await env.SNAPSHOTS.head(objectKey('snap1', '/media/b/veiledning.pdf')))?.httpMetadata?.contentType).toBe('application/pdf');
	});

	it('stores a resized image under its size, fetched with the same parameters', async () => {
		const origin = fakeOrigin({ '/media/a/bilde.png': () => new Response('liten', { headers: { 'content-type': 'image/png' } }) });

		const result = await capturePaths(deps(origin), 'snap1', ['/media/a/bilde.png?height=488&width=698'], 1);

		expect(result.stored).toBe(1);
		const request = origin.fetch.mock.calls[0][0] as Request;
		expect(new URL(request.url).search).toBe('?height=488&width=698');
		expect(await (await env.SNAPSHOTS.get(objectKey('snap1', '/media/a/bilde.png?height=488&width=698')))?.text()).toBe('liten');
	});

	it('skips files larger than MAX_FILE_BYTES and reports them as failed', async () => {
		const origin = fakeOrigin({
			'/media/a/film.mp4': () => new Response('x', { headers: { 'content-length': String(MAX_FILE_BYTES + 1) } }),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/media/a/film.mp4'], 1);

		expect(result.stored).toBe(0);
		expect(result.failed).toEqual([{ path: '/media/a/film.mp4', status: `too large (${MAX_FILE_BYTES + 1} bytes)` }]);
		expect(await env.SNAPSHOTS.head(objectKey('snap1', '/media/a/film.mp4'))).toBeNull();
	});

	it('stores a file larger than MAX_BUFFERED_BYTES when the origin gives its length', async () => {
		const size = MAX_BUFFERED_BYTES + 1;
		const origin = fakeOrigin({
			'/media/a/stor.pdf': () => new Response(new Uint8Array(size).fill(7), { headers: { 'content-length': String(size) } }),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/media/a/stor.pdf'], 1);

		expect(result).toMatchObject({ stored: 1, failed: [] });
		const stored = await env.SNAPSHOTS.get(objectKey('snap1', '/media/a/stor.pdf'));
		expect(stored?.size).toBe(size);
		expect(stored?.httpMetadata?.contentType).toBe('application/pdf');
	});

	it('reads files without a length, and HTML, CSS and JavaScript, only up to MAX_BUFFERED_BYTES', async () => {
		const unsized = () =>
			new Response(
				new ReadableStream({
					pull(controller) {
						controller.enqueue(new Uint8Array(1024 * 1024));
					},
				}),
			);
		const origin = fakeOrigin({
			'/media/a/uten-lengde.pdf': unsized,
			'/stor/': () =>
				new Response(new Uint8Array(MAX_BUFFERED_BYTES + 1), {
					headers: { 'content-type': 'text/html', 'content-length': String(MAX_BUFFERED_BYTES + 1) },
				}),
		});

		const result = await capturePaths(deps(origin), 'snap1', ['/media/a/uten-lengde.pdf', '/stor/'], 2);

		expect(result.stored).toBe(0);
		expect(result.failed.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
			{ path: '/media/a/uten-lengde.pdf', status: `too large (over ${MAX_BUFFERED_BYTES} bytes)` },
			{ path: '/stor/', status: `too large (over ${MAX_BUFFERED_BYTES} bytes)` },
		]);
	});

	it('reports a 404 for an optional path as unavailable, not as a failure', async () => {
		const origin = fakeOrigin({});

		const result = await capturePaths(deps(origin), 'snap1', ['/llms.txt', '/mangler/'], 1, { optionalPaths: new Set(['/llms.txt']) });

		expect(result.unavailable).toEqual(['/llms.txt']);
		expect(result.failed).toEqual([{ path: '/mangler/', status: 404 }]);
	});
});

describe('toRedirectTarget', () => {
	it('stores same-site targets as paths and keeps other sites as full URLs', () => {
		expect(toRedirectTarget(`${SITE}/hjelp/innlogging/`, '/gammel/', SITE)).toBe('/hjelp/innlogging/');
		expect(toRedirectTarget(`${SITE}/sok/?q=a`, '/gammel/', SITE)).toBe('/sok/?q=a');
		expect(toRedirectTarget('../ny/', '/a/gammel/', SITE)).toBe('/a/ny/');
		expect(toRedirectTarget('https://www.digdir.no/x', '/gammel/', SITE)).toBe('https://www.digdir.no/x');
	});
});

describe('captureNotFoundPage', () => {
	beforeEach(clearBucket);

	it('stores the 404 page with its headers', async () => {
		const origin = fakeOrigin({
			'/__snapshot-404__': () =>
				new Response('<link href="/vendor.css">Fant ikke siden', {
					status: 404,
					headers: { 'content-type': 'text/html', 'content-security-policy': "default-src 'self'" },
				}),
		});

		const result = await captureNotFoundPage(deps(origin), 'snap1');

		expect(result).toMatchObject({ stored: 1, failed: [], assetPaths: ['/vendor.css'] });
		expect(result.headers).toEqual({ '404': { 'content-security-policy': "default-src 'self'" } });
		expect(await (await env.SNAPSHOTS.get(notFoundKey('snap1')))?.text()).toBe('<link href="/vendor.css">Fant ikke siden');
	});

	it('rejects anything that is not a 404 page, such as an error while the CMS is down', async () => {
		const origin = fakeOrigin({ '/__snapshot-404__': () => new Response('error', { status: 500 }) });

		const result = await captureNotFoundPage(deps(origin), 'snap1');

		expect(result.stored).toBe(0);
		expect(result.failed).toEqual([{ path: '/__snapshot-404__', status: 'expected 404 page, got 500 text/plain;charset=UTF-8' }]);
		expect(await env.SNAPSHOTS.get(notFoundKey('snap1'))).toBeNull();
	});
});

describe('findUnlistedLinks', () => {
	it('drops links that became known or are redirects, and sorts the rest', () => {
		const links = { '/b/': '/', '/a/': '/x/', '/kjent/': '/', '/gammel/': '/' };
		const result = findUnlistedLinks(links, new Set(['/kjent/']), { '/gammel/': '/ny/' });

		expect(result).toEqual([
			{ path: '/a/', linkedFrom: '/x/' },
			{ path: '/b/', linkedFrom: '/' },
		]);
	});

	it('keeps the full count but only a sample in the manifest', () => {
		const many = Array.from({ length: 120 }, (_, i) => ({ path: `/side-${i}/`, linkedFrom: '/' }));
		const summary = summarizeUnlisted(many);

		expect(summary.count).toBe(120);
		expect(summary.sample).toHaveLength(50);
	});
});

describe('writeManifest', () => {
	beforeEach(clearBucket);

	it('writes the full unlisted list next to the manifest', async () => {
		const unlisted = [{ path: '/a/', linkedFrom: '/' }];
		await writeManifest(deps(fakeOrigin({})), { id: 'snap1' } as SnapshotManifest, {}, unlisted);

		expect(await (await env.SNAPSHOTS.get(unlistedKey('snap1')))?.json()).toEqual(unlisted);
	});

	it('writes each distinct set of headers once', async () => {
		const page = { 'content-security-policy': "default-src 'self'" };
		await writeManifest(deps(fakeOrigin({})), { id: 'snap1' } as SnapshotManifest, {}, [], { '/': page, '/a': { ...page }, '/x.png': {} });

		expect(await (await env.SNAPSHOTS.get(headersKey('snap1')))?.json()).toEqual({
			sets: [page, {}],
			paths: { '/': 0, '/a': 0, '/x.png': 1 },
		});
	});

	it('groups headers regardless of their order', () => {
		expect(groupHeaders({ '/a': { a: '1', b: '2' }, '/b': { b: '2', a: '1' } }).sets).toHaveLength(1);
	});
});

describe('validateManifest', () => {
	const manifest = (pages: number, sitemapUrls: number) => ({ pages, sitemapUrls, failed: [] }) as unknown as SnapshotManifest;

	it('rejects a sitemap much smaller than the current snapshot\'s, which is what a frontend without CMS gives', () => {
		const current = { ...manifest(100, 100), id: 'forrige' };
		expect(validateManifest(manifest(2, 2), 0.98, current)).toContain('the sitemap has 2 pages, against 100 in the current snapshot forrige');
		expect(validateManifest(manifest(85, 85), 0.98, current)).toBeNull();
		expect(validateManifest(manifest(2, 2), 0.98, null)).toBeNull();
	});

	it('rejects a snapshot without the front page, whether it was listed or linked', () => {
		const failed = [{ path: '/', status: 'not cacheable (no-store)' }];
		expect(validateManifest({ ...manifest(100, 100), failed }, 0.9)).toContain('the front page failed (not cacheable (no-store))');
		const linked = { ...manifest(100, 100), linked: { failed } } as unknown as SnapshotManifest;
		expect(validateManifest(linked, 0.9)).toContain('the front page failed');
	});

	it('accepts a snapshot above the threshold', () => {
		expect(validateManifest(manifest(99, 100), 0.98)).toBeNull();
	});

	it('rejects a snapshot taken while the origin was failing', () => {
		expect(validateManifest(manifest(10, 100), 0.98)).toContain('only 10 of 100');
	});

	it('counts extra paths as expected pages, except those unavailable in the environment', () => {
		expect(validateManifest({ ...manifest(100, 100), extraPaths: 10 }, 0.98)).toContain('only 100 of 110');
		expect(validateManifest({ ...manifest(3, 2), extraPaths: 2, unavailable: ['/llms.txt'] }, 1)).toBeNull();
	});

	it('does not count linked pages, so following links cannot hide missing listed pages', () => {
		const withLinked = { ...manifest(50, 100), linked: { stored: 900 } } as SnapshotManifest;
		expect(validateManifest(withLinked, 0.98)).toContain('only 50 of 100');
	});

	it("rejects a snapshot that misses any of Astro's CSS or JavaScript, but not other files", () => {
		const failed = [
			{ path: '/media/a/slettet.pdf', status: 404 },
			{ path: '/_astro/app.123.css', status: 404 },
		];
		expect(validateManifest({ ...manifest(100, 100), failed }, 0.98)).toContain(
			"1 of Astro's CSS and JavaScript files are missing: /_astro/app.123.css (404)",
		);
		expect(validateManifest({ ...manifest(100, 100), failed: failed.slice(0, 1) }, 0.98)).toBeNull();
	});
});

describe('parseTestSelection', () => {
	it('treats a run without limit or paths as a normal run', () => {
		expect(parseTestSelection(undefined)).toBeNull();
		expect(parseTestSelection({})).toBeNull();
	});

	it('accepts a limit or a list of paths', () => {
		expect(parseTestSelection({ limit: 10 })).toEqual({ limit: 10 });
		expect(parseTestSelection({ paths: ['/', '/artikler/', '/artikler'] })).toEqual({ paths: ['/', '/artikler'] });
	});

	it.each([
		[{ limit: 0 }, 'limit'],
		[{ limit: 2.5 }, 'limit'],
		[{ limit: '10' }, 'limit'],
		[{ limit: 100000 }, 'limit'],
		[{ paths: [] }, 'paths'],
		[{ paths: ['artikler'] }, 'paths'],
		[{ paths: ['https://evil.example/'] }, 'paths'],
		[{ paths: ['//evil.example/'] }, 'paths'],
		[{ limit: 5, paths: ['/'] }, 'either'],
	])('rejects %j', (params, message) => {
		expect(() => parseTestSelection(params)).toThrow(message);
	});
});

describe('cleanupSnapshots', () => {
	beforeEach(clearBucket);

	async function snapshot(id: string, { promoted }: { promoted: boolean }) {
		await env.SNAPSHOTS.put(`snapshots/${id}/p/index.html`, id);
		if (promoted) await env.SNAPSHOTS.put(promotedKey(id), '');
	}

	it('keeps the newest promoted snapshots and never deletes the current one', async () => {
		for (const id of ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']) await snapshot(id, { promoted: true });
		await env.FALLBACK_KV.put(CURRENT_POINTER_KEY, JSON.stringify({ id: '2026-11-01', createdAt: '' }));

		await env.SNAPSHOTS.put('snapshots/test-2026-11-06/p/index.html', 'test run');

		const deleted = await cleanupSnapshots(deps(fakeOrigin({})), 2);

		expect(deleted.sort()).toEqual(['2026-11-02', '2026-11-03']);
		const remaining = (await env.SNAPSHOTS.list({ prefix: 'snapshots/', delimiter: '/' })).delimitedPrefixes.sort();
		expect(remaining).toEqual(['snapshots/2026-11-01/', 'snapshots/2026-11-04/', 'snapshots/2026-11-05/', 'snapshots/test-2026-11-06/']);
	});

	it('does not count snapshots that were never promoted, and deletes them once they are older than the current one', async () => {
		await snapshot('2026-11-01', { promoted: true });
		for (const id of ['2026-11-02', '2026-11-03', '2026-11-04']) await snapshot(id, { promoted: false });
		await snapshot('2026-11-05', { promoted: true });
		// A run that is still going.
		await snapshot('2026-11-06', { promoted: false });
		await env.FALLBACK_KV.put(CURRENT_POINTER_KEY, JSON.stringify({ id: '2026-11-05', createdAt: '' }));

		const deleted = await cleanupSnapshots(deps(fakeOrigin({})), 3);

		expect(deleted.sort()).toEqual(['2026-11-02', '2026-11-03', '2026-11-04']);
		const remaining = (await env.SNAPSHOTS.list({ prefix: 'snapshots/', delimiter: '/' })).delimitedPrefixes.sort();
		expect(remaining).toEqual(['snapshots/2026-11-01/', 'snapshots/2026-11-05/', 'snapshots/2026-11-06/']);
	});

	it('marks a snapshot as promoted, and does not replace a newer current snapshot', async () => {
		await env.FALLBACK_KV.delete(CURRENT_POINTER_KEY);

		expect(await promoteSnapshot(deps(fakeOrigin({})), { id: '2026-11-07', createdAt: '' })).toBe(true);
		expect(await promoteSnapshot(deps(fakeOrigin({})), { id: '2026-11-06', createdAt: '' })).toBe(false);

		expect(await env.SNAPSHOTS.head(promotedKey('2026-11-06'))).not.toBeNull();
		expect(await env.FALLBACK_KV.get(CURRENT_POINTER_KEY, 'json')).toEqual({ id: '2026-11-07', createdAt: '' });
	});
});
