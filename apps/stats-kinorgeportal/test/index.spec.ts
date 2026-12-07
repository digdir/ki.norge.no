import { applyD1Migrations, env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sitePages } from '../src/cms';
import { collectableDays, run } from '../src/index';
import { pagePath } from '../src/store';

interface Query {
	filter: Record<string, unknown>;
	dimension: string;
	human: boolean;
	date: string;
}
type Group = { count: number; sum: { visits: number }; dimensions: Record<string, string> };
type Answer = (q: Query) => Group[] | Response;

let answer: Answer;
const queries: Query[] = [];

type CmsItem = { id: string; contentType: string; route: { path: string }; properties: { slug?: string; erNynorsk?: boolean } };
const item = (contentType: string, route: string, properties: CmsItem['properties'] = {}): CmsItem => ({
	id: route,
	contentType,
	route: { path: route },
	properties,
});
// A guide with a step on nynorsk, and an article whose place in the CMS's tree is not its address on the site.
const SITE: CmsItem[] = [
	item('forside', '/'),
	item('globaleInnstillinger', '/globale-innstillinger/'),
	item('artikler', '/artikler/'),
	item('artikkel', '/en-artikkel/', { slug: 'ny-artikkel', erNynorsk: false }),
	item('veiledningGuide', '/kom-i-gang/', { slug: 'kom-i-gang' }),
	item('veiledningSteg', '/kom-i-gang/steg-ein/', { slug: 'steg-1', erNynorsk: true }),
	item('stegartikkel', '/kom-i-gang/steg-ein/meir/', { slug: 'meir', erNynorsk: true }),
];
let cms: () => CmsItem[] | Response;
const cmsRequests: URL[] = [];

function page(path: string, count: number, visits = count): Group {
	return { count, sum: { visits }, dimensions: { clientRequestPath: path } };
}
function referrer(host: string, count: number): Group {
	return { count, sum: { visits: count }, dimensions: { clientRefererHost: host } };
}

// Two pages and two referrers a day; bots account for some of the views on /.
const typicalDay: Answer = (q) =>
	q.dimension === 'clientRequestPath'
		? q.human
			? [page('/', 60, 50), page("/hjelp/o'neill/", 5, 4)]
			: [page('/', 100, 80), page("/hjelp/o'neill/", 5, 4)]
		: q.human
			? [referrer('', 20), referrer('www.google.com', 45)]
			: [referrer('', 55), referrer('www.google.com', 50)];

beforeAll(async () => {
	await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

beforeEach(async () => {
	await env.DB.batch(['page_views', 'referrer_views', 'collected_days', 'page_languages'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
	queries.length = 0;
	cmsRequests.length = 0;
	answer = typicalDay;
	cms = () => SITE;
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.pathname.startsWith('/umbraco/delivery/')) {
			cmsRequests.push(url);
			const items = cms();
			if (items instanceof Response) return items;
			const skip = Number(url.searchParams.get('skip'));
			return Response.json({ total: items.length, items: items.slice(skip, skip + Number(url.searchParams.get('take'))) });
		}
		const body = JSON.parse(String(init?.body));
		const filter = body.variables.filter as Record<string, unknown>;
		const q: Query = {
			filter,
			dimension: /orderBy: \[(\w+)_ASC\]/.exec(body.query)?.[1] ?? '',
			human: 'botScoreSrcName_notin' in filter,
			date: String(filter.datetime_geq).slice(0, 10),
		};
		queries.push(q);
		if (!body.query.includes('orderBy')) {
			return Response.json({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [{ avg: { sampleInterval: 1.6 } }] }] } } });
		}
		const result = answer(q);
		if (result instanceof Response) return result;
		return Response.json({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: result }] } }, errors: null });
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

// The schedule's first run after a day has settled, when Cloudflare still has 31 earlier days.
const NOW = new Date('2026-11-30T02:30:00Z');

async function storedDays() {
	const { results } = await env.DB.prepare('SELECT date FROM collected_days ORDER BY date').all();
	return results;
}

describe('collectableDays', () => {
	it('covers what Cloudflare still has, up to the last day that has settled', () => {
		const days = collectableDays(NOW);
		expect(days[0]).toBe('2026-10-30');
		expect(days.at(-1)).toBe('2026-11-29');
		expect(days).toHaveLength(31);
	});

	it('leaves yesterday until its data has settled', () => {
		expect(collectableDays(new Date('2026-11-30T01:30:00Z')).at(-1)).toBe('2026-11-28');
	});
});

describe('run', () => {
	it('stores page views and referrers with and without bots, and the daily totals', async () => {
		await run(env, NOW);

		const pages = await env.DB.prepare("SELECT * FROM page_views WHERE date = '2026-10-30' ORDER BY path").all();
		expect(pages.results).toEqual([
			{ date: '2026-10-30', path: '/', views: 100, visits: 80, human_views: 60, human_visits: 50 },
			{ date: '2026-10-30', path: "/hjelp/o'neill/", views: 5, visits: 4, human_views: 5, human_visits: 4 },
		]);
		const referrers = await env.DB.prepare("SELECT * FROM referrer_views WHERE date = '2026-10-30' ORDER BY referrer_host").all();
		expect(referrers.results).toEqual([
			{ date: '2026-10-30', referrer_host: '', views: 55, human_views: 20 },
			{ date: '2026-10-30', referrer_host: 'www.google.com', views: 50, human_views: 45 },
		]);
		const totals = await env.DB.prepare("SELECT * FROM daily_totals WHERE date = '2026-10-30'").first();
		expect(totals).toEqual({ date: '2026-10-30', views: 105, visits: 84, human_views: 65, human_visits: 54 });
		const day = await env.DB.prepare("SELECT sample_interval FROM collected_days WHERE date = '2026-10-30'").first('sample_interval');
		expect(day).toBe(1.6);
	});

	it('counts an address with and without a trailing slash as one page', async () => {
		answer = (q) =>
			q.dimension === 'clientRequestPath'
				? q.human
					? [page('/sok', 3, 2), page('/sok/', 10, 9)]
					: [page('/sok', 4, 3), page('/sok/', 12, 10), page('/robots.txt', 1)]
				: [];
		await run(env, NOW);

		const pages = await env.DB.prepare("SELECT * FROM page_views WHERE date = '2026-10-30' ORDER BY path").all();
		expect(pages.results).toEqual([
			{ date: '2026-10-30', path: '/robots.txt', views: 1, visits: 1, human_views: 0, human_visits: 0 },
			{ date: '2026-10-30', path: '/sok/', views: 16, visits: 13, human_views: 13, human_visits: 11 },
		]);
	});

	it.each([
		['/', '/'],
		['/hjelp', '/hjelp/'],
		['/hjelp/', '/hjelp/'],
		['/skjemaoversikt/a/b', '/skjemaoversikt/a/b/'],
		['/robots.txt', '/robots.txt'],
		['/v1.2/side', '/v1.2/side/'],
	])('stores %s as %s', (path, stored) => {
		expect(pagePath(path)).toBe(stored);
	});

	it('asks for one UTC day of successful HTML page views on the configured host', async () => {
		await run(env, NOW);

		const q = queries.find((x) => x.date === '2026-10-30' && !x.human)!;
		expect(q.filter).toMatchObject({
			clientRequestHTTPHost: 'ki.norge.no',
			requestSource: 'eyeball',
			clientRequestHTTPMethodName: 'GET',
			edgeResponseContentTypeName: 'html',
			edgeResponseStatus: 200,
			datetime_geq: '2026-10-30T00:00:00Z',
			datetime_lt: '2026-10-31T00:00:00Z',
		});
		const init = vi.mocked(fetch).mock.calls[0][1]!;
		expect(new Headers(init.headers).get('Authorization')).toBe('Bearer test-token');
	});

	it('fills in the oldest missing days first, a few per run, until it has them all', async () => {
		await run(env, NOW);
		expect((await storedDays()).map((d) => d.date)).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03']);

		for (let i = 0; i < 6; i++) await run(env, NOW);
		expect(await storedDays()).toHaveLength(31);

		queries.length = 0;
		await run(env, NOW);
		expect(queries).toHaveLength(0);
	});

	it('picks up a day that has dropped out of a pass, while Cloudflare still has it', async () => {
		await env.DB.prepare("INSERT INTO collected_days (date, collected_at, sample_interval) VALUES ('2026-10-30', 'x', 1)").run();
		await run(env, NOW);
		expect((await storedDays()).map((d) => d.date)).toContain('2026-11-03');
		expect(queries.some((q) => q.date === '2026-10-30')).toBe(false);
	});

	it('keeps the other days when one fails, reports the failure, and retries the day next run', async () => {
		answer = (q) => (q.date === '2026-10-31' ? new Response('upstream error', { status: 502 }) : typicalDay(q));

		await expect(run(env, NOW)).rejects.toThrow('1 step(s) failed');
		const days = (await storedDays()).map((d) => d.date);
		expect(days).toEqual(['2026-10-30', '2026-11-01', '2026-11-02', '2026-11-03']);
		const partial = await env.DB.prepare("SELECT COUNT(*) AS n FROM page_views WHERE date = '2026-10-31'").first('n');
		expect(partial).toBe(0);

		answer = typicalDay;
		await run(env, NOW);
		expect((await storedDays()).map((d) => d.date)).toContain('2026-10-31');
	});

	it('fails on errors the GraphQL API reports in its body', async () => {
		answer = () => Response.json({ data: null, errors: [{ message: 'not authorized for that zone' }] });
		await expect(run(env, NOW)).rejects.toThrow('5 step(s) failed');
		expect(await storedDays()).toHaveLength(0);
	});

	it('follows pages of results past the API limit of 10,000 rows', async () => {
		const first = Array.from({ length: 10000 }, (_, i) => page(`/p/${String(i).padStart(5, '0')}/`, 1));
		answer = (q) => {
			if (q.dimension !== 'clientRequestPath' || q.human) return [];
			return q.filter.clientRequestPath_gt === undefined ? first : [page('/zz/', 7)];
		};

		await run(env, NOW);

		const pageQueries = queries.filter((q) => q.date === '2026-10-30' && q.dimension === 'clientRequestPath' && !q.human);
		expect(pageQueries.map((q) => q.filter.clientRequestPath_gt)).toEqual([undefined, '/p/09999/']);
		const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM page_views WHERE date = '2026-10-30'").first('n');
		expect(n).toBe(10001);
	});
});

describe('målform', () => {
	async function stored() {
		const { results } = await env.DB.prepare('SELECT path, language, content_type FROM page_languages ORDER BY path').all();
		return results.map((r) => [r.path, r.language, r.content_type]);
	}

	it('reads the målform of each page from the CMS, by its address on the site', async () => {
		await run(env, NOW);
		expect(await stored()).toEqual([
			['/', 'nb', 'forside'],
			['/artikler/', 'nb', 'artikler'],
			['/artikler/ny-artikkel/', 'nb', 'artikkel'],
			['/veiledning/kom-i-gang/', 'nb', 'veiledningGuide'],
			['/veiledning/kom-i-gang/steg-1/', 'nn', 'veiledningSteg'],
			['/veiledning/kom-i-gang/steg-1/meir/', 'nn', 'stegartikkel'],
		]);
		expect(cmsRequests[0].searchParams.get('fields')).toBe('properties[slug,erNynorsk]');
	});

	it('follows a change of målform, and keeps an address the CMS no longer lists', async () => {
		await run(env, NOW);
		cms = () => [...SITE.slice(0, 4).map((i) => (i.contentType === 'artikkel' ? { ...i, properties: { ...i.properties, erNynorsk: true } } : i))];
		await run(env, NOW);
		const rows = await stored();
		expect(rows).toContainEqual(['/artikler/ny-artikkel/', 'nn', 'artikkel']);
		expect(rows).toContainEqual(['/veiledning/kom-i-gang/steg-1/', 'nn', 'veiledningSteg']);
	});

	it('reads every page of a long list', async () => {
		const many = Array.from({ length: 1200 }, (_, i) => item('artikkel', `/a${i}/`, { slug: `a${i}` }));
		cms = () => many;
		await run(env, NOW);
		expect(cmsRequests.map((u) => u.searchParams.get('skip'))).toEqual(['0', '500', '1000']);
		expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM page_languages').first('n')).toBe(1200);
	});

	it('collects the days even when the CMS is down, and reports it', async () => {
		cms = () => new Response('bad gateway', { status: 502 });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(run(env, NOW)).rejects.toThrow('1 step(s) failed');
		expect(await storedDays()).toHaveLength(5);
		expect(await stored()).toEqual([]);
	});

	it('keeps what it has when the CMS lists no pages', async () => {
		await run(env, NOW);
		cms = () => [];
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(run(env, NOW)).rejects.toThrow('1 step(s) failed');
		expect(await stored()).toHaveLength(6);
	});

	it('leaves out pages without an address on the site', () => {
		const pages = sitePages([
			item('artikkel', '/uten-slug/'),
			item('veiledningSteg', '/foreldrelos/', { slug: 'steg' }),
			item('globaleInnstillinger', '/innstillinger/', { slug: 'x' }),
			item('side', '/personvern/', { slug: 'personvern' }),
		]);
		expect(pages).toEqual([{ path: '/personvern/', language: 'nb', contentType: 'side' }]);
	});
});
