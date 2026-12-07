import { applyD1Migrations, env } from 'cloudflare:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { referrerCategory } from '../src/referrers';

const TEAM = 'https://digdir-test.cloudflareaccess.com';
const AUD = 'test-audience';
const accessEnv = () => ({ ...env, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD });
const unconfigured = () => ({ ...env, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' });

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let jwks: { keys: object[] };

async function token(claims: { aud?: string; iss?: string; exp?: string } = {}) {
	return new SignJWT({ email: 'someone@digdir.no' })
		.setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
		.setIssuer(claims.iss ?? TEAM)
		.setAudience(claims.aud ?? AUD)
		.setIssuedAt()
		.setExpirationTime(claims.exp ?? '5m')
		.sign(keys.privateKey);
}

async function get(path: string, options: { jwt?: string; env?: Env; host?: string; method?: string } = {}) {
	const headers = new Headers();
	if (options.jwt) headers.set('Cf-Access-Jwt-Assertion', options.jwt);
	const request = new Request(`https://${options.host ?? 'statistikk-kinorge.altinn.no'}${path}`, { headers, method: options.method ?? 'GET' });
	return worker.fetch(request as Request<unknown, IncomingRequestCfProperties>, options.env ?? accessEnv());
}
const authed = async (path: string) => get(path, { jwt: await token() });

beforeAll(async () => {
	await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
	keys = await generateKeyPair('RS256');
	jwks = { keys: [{ ...(await exportJWK(keys.publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' }] };
});

beforeEach(async () => {
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url === `${TEAM}/cdn-cgi/access/certs`) return Response.json(jwks);
		return new Response('unexpected request', { status: 500 });
	});
	await env.DB.batch(['page_views', 'referrer_views', 'collected_days', 'page_languages'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
	await env.DB.batch([
		env.DB.prepare(`INSERT INTO collected_days VALUES ('2026-11-01', 'x', 13.2), ('2026-11-02', 'x', 1.5), ('2026-11-04', 'x', 1.4)`),
		env.DB.prepare(
			`INSERT INTO page_views VALUES
			('2026-11-01', '/', 100, 90, 60, 55),
			('2026-11-01', '/artikler/', 10, 9, 10, 9),
			('2026-11-02', '/', 200, 180, 120, 110),
			('2026-11-02', '/eksempler/a/', 30, 25, 5, 4),
			('2026-11-04', '/artikler/', 7, 6, 7, 6)`,
		),
		env.DB.prepare(
			`INSERT INTO referrer_views VALUES
			('2026-11-01', '', 50, 10), ('2026-11-01', 'www.google.com', 40, 39),
			('2026-11-02', 'chatgpt.com', 3, 3), ('2026-11-02', 'www.google.com', 60, 58), ('2026-11-02', 'www.digdir.no', 9, 9)`,
		),
	]);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('access', () => {
	it('is closed to everyone until Cloudflare Access is configured', async () => {
		const response = await get('/', { env: unconfigured(), jwt: await token() });
		expect(response.status).toBe(503);
		expect(await response.text()).toContain('ikke satt opp');
	});

	it('takes the team domain with a trailing slash, and treats one that is not a URL as not configured', async () => {
		expect((await get('/', { env: { ...accessEnv(), ACCESS_TEAM_DOMAIN: `${TEAM}/` }, jwt: await token() })).status).toBe(200);
		expect((await get('/', { env: { ...accessEnv(), ACCESS_TEAM_DOMAIN: 'shiny-mouse' }, jwt: await token() })).status).toBe(503);
	});

	it('refuses requests that did not come through Cloudflare Access', async () => {
		expect((await get('/')).status).toBe(401);
		expect((await get('/api/coverage')).status).toBe(401);
		expect((await get('/app.js')).status).toBe(401);
	});

	it('refuses tokens that are forged, for another application or expired', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const otherKeys = await generateKeyPair('RS256');
		const forged = await new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setIssuer(TEAM).setAudience(AUD).setExpirationTime('5m').sign(otherKeys.privateKey);
		expect((await get('/', { jwt: forged })).status).toBe(403);
		expect((await get('/', { jwt: await token({ aud: 'another-app' }) })).status).toBe(403);
		expect(warn).toHaveBeenLastCalledWith('Refused an Access token: ERR_JWT_CLAIM_VALIDATION_FAILED (aud)');
		expect((await get('/', { jwt: await token({ iss: 'https://other.cloudflareaccess.com' }) })).status).toBe(403);
		expect((await get('/', { jwt: await token({ exp: '-1m' }) })).status).toBe(403);
		expect((await get('/', { jwt: 'not-a-jwt' })).status).toBe(403);
	});

	it('serves the page and the API with a valid token', async () => {
		const page = await authed('/');
		expect(page.status).toBe(200);
		expect(await page.text()).toContain('Besøksstatistikk <span>for ki.norge.no</span>');
		expect((await authed('/api/coverage')).status).toBe(200);
	});

	it('serves each part of the page at its address in the menu, only with a valid token', async () => {
		for (const [path, heading] of [
			['/', '<h1 class="ds-heading" data-size="lg">Sider</h1>'],
			['/trafikkilder', '<h1 class="ds-heading" data-size="lg">Trafikkilder</h1>'],
			['/om-tallene', '<h1 class="ds-heading" data-size="lg">Om tallene</h1>'],
		]) {
			const page = await authed(path);
			expect(page.status).toBe(200);
			expect(page.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
			const html = await page.text();
			expect(html).toContain(heading);
			expect(html).toContain(`<a href="${path}" aria-current="page">`);
			for (const file of ['/fonts/fonts.css', '/designsystemet/designsystemet.css', '/designsystemet/theme.css', '/designsystemet/designsystemet.js']) {
				expect(html).toContain(`"${file}"`);
			}
			expect((await get(path)).status).toBe(401);
		}
		expect((await authed('/common.js')).status).toBe(200);
		expect((await authed('/trafikkilder.js')).status).toBe(200);
	});

	it('skips the check for local development, but only on localhost', async () => {
		const local = { ...unconfigured(), LOCAL_DEV: 'true' };
		expect((await get('/', { env: local, host: 'localhost:8787' })).status).toBe(200);
		expect((await get('/', { env: local })).status).toBe(503);
		expect((await get('/', { env: { ...local, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD } })).status).toBe(401);
	});

	it('sends security headers, also on refusals', async () => {
		for (const response of [await get('/'), await authed('/')]) {
			expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
			expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		}
	});

	it('only answers GET and HEAD', async () => {
		expect((await get('/api/coverage', { jwt: await token(), method: 'POST' })).status).toBe(405);
	});
});

describe('api', () => {
	it('tells which days there are numbers for', async () => {
		expect(await (await authed('/api/coverage')).json()).toEqual({
			first: '2026-11-01',
			last: '2026-11-04',
			days: 3,
			lastApproximate: '2026-11-01',
		});
	});

	it('sums the days collected in the period, and marks the approximate ones', async () => {
		const body = await (await authed('/api/daily?from=2026-11-01&to=2026-11-03')).json();
		expect(body).toEqual({
			from: '2026-11-01',
			to: '2026-11-03',
			rows: [
				{ date: '2026-11-01', views: 110, visits: 99, human_views: 70, human_visits: 64, approximate: 1 },
				{ date: '2026-11-02', views: 230, visits: 205, human_views: 125, human_visits: 114, approximate: 0 },
			],
		});
	});

	it('gives one page per day, with 0 on days it had no views', async () => {
		const body = await (await authed('/api/daily?from=2026-11-01&to=2026-11-04&path=%2Fartikler%2F')).json<{ rows: object[] }>();
		expect(body.rows).toEqual([
			{ date: '2026-11-01', views: 10, visits: 9, human_views: 10, human_visits: 9, approximate: 1 },
			{ date: '2026-11-02', views: 0, visits: 0, human_views: 0, human_visits: 0, approximate: 0 },
			{ date: '2026-11-04', views: 7, visits: 6, human_views: 7, human_visits: 6, approximate: 0 },
		]);
	});

	it('ranks pages by views without bots, or with them', async () => {
		const human = await (await authed('/api/pages?from=2026-11-01&to=2026-11-04')).json<{ total: number; rows: { path: string }[] }>();
		expect(human.total).toBe(3);
		expect(human.rows.map((r) => r.path)).toEqual(['/', '/artikler/', '/eksempler/a/']);
		expect(human.rows[0]).toEqual({ path: '/', views: 300, visits: 270, human_views: 180, human_visits: 165, language: 'nb' });

		const all = await (await authed('/api/pages?from=2026-11-01&to=2026-11-04&sort=all')).json<{ rows: { path: string }[] }>();
		expect(all.rows.map((r) => r.path)).toEqual(['/', '/eksempler/a/', '/artikler/']);
	});

	it('searches page addresses without regard to case, and limits the list', async () => {
		const found = await (await authed('/api/pages?from=2026-11-01&to=2026-11-04&q=EKSEMPLER')).json<{ total: number; rows: object[] }>();
		expect(found.total).toBe(1);
		const limited = await (await authed('/api/pages?from=2026-11-01&to=2026-11-04&limit=1')).json<{ total: number; rows: object[] }>();
		expect(limited.rows).toHaveLength(1);
		expect(limited.total).toBe(3);
		expect((await (await authed('/api/pages?from=2026-11-01&to=2026-11-04&limit=')).json<{ rows: object[] }>()).rows).toHaveLength(3);
		for (const limit of ['-1', '0', '1.5', 'abc']) {
			expect((await authed(`/api/pages?from=2026-11-01&to=2026-11-04&limit=${limit}`)).status).toBe(400);
		}
	});

	it('answers 500 with the security headers when something fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const broken = {
			prepare() {
				throw new Error('D1 is down');
			},
		} as unknown as D1Database;
		const response = await get('/api/coverage', { jwt: await token(), env: { ...accessEnv(), DB: broken } });
		expect(response.status).toBe(500);
		expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
		expect(await response.text()).not.toContain('D1 is down');
	});

	it('sums referrers over the period and puts each in a category', async () => {
		const body = await (await authed('/api/referrers?from=2026-11-01&to=2026-11-02')).json<{ rows: object[] }>();
		expect(body.rows).toEqual([
			{ host: 'www.google.com', views: 100, human_views: 97, category: 'search' },
			{ host: '', views: 50, human_views: 10, category: 'direct' },
			{ host: 'www.digdir.no', views: 9, human_views: 9, category: 'public' },
			{ host: 'chatgpt.com', views: 3, human_views: 3, category: 'ai' },
		]);
	});

	it('puts links from the site itself in a category of their own', async () => {
		await env.DB.prepare(`INSERT INTO referrer_views VALUES ('2026-11-02', 'ki.norge.no', 20, 18)`).run();
		const response = await authed('/api/referrers?from=2026-11-02&to=2026-11-02');
		const body = await response.json<{ rows: { host: string; category: string }[] }>();
		expect(body.rows.find((r) => r.host === 'ki.norge.no')?.category).toBe('internal');
		const csv = await (await authed('/api/referrers?from=2026-11-02&to=2026-11-02&format=csv')).text();
		expect(csv).toContain('ki.norge.no;Lenke på nettstedet selv;18;20');
	});

	it('sums the referrers per day and category', async () => {
		const body = await (await authed('/api/referrers/daily?from=2026-11-01&to=2026-11-04')).json<{ rows: object[] }>();
		expect(body.rows).toEqual([
			{ date: '2026-11-01', approximate: 1, category: 'direct', views: 50, human_views: 10 },
			{ date: '2026-11-01', approximate: 1, category: 'search', views: 40, human_views: 39 },
			{ date: '2026-11-02', approximate: 0, category: 'ai', views: 3, human_views: 3 },
			{ date: '2026-11-02', approximate: 0, category: 'public', views: 9, human_views: 9 },
			{ date: '2026-11-02', approximate: 0, category: 'search', views: 60, human_views: 58 },
		]);
		await env.DB.prepare(
			`INSERT INTO referrer_views VALUES ('2026-11-02', 'www.example.com', 4, 4), ('2026-11-02', 'ki.norge.no', 20, 18)`,
		).run();
		const moreResponse = await authed('/api/referrers/daily?from=2026-11-02&to=2026-11-02');
		const more = await moreResponse.json<{ rows: { category: string; views: number }[] }>();
		expect(more.rows.map((r) => [r.category, r.views])).toEqual([
			['ai', 3],
			['internal', 20],
			['other', 4],
			['public', 9],
			['search', 60],
		]);
		const csv = await (await authed('/api/referrers/daily?from=2026-11-01&to=2026-11-02&category=search&format=csv')).text();
		expect(csv.trim().split('\r\n')).toEqual([
			'Dato;Kategori;Sidevisninger uten roboter;Sidevisninger alle;Anslått',
			'2026-11-01;Søkemotor;39;40;ja',
			'2026-11-02;Søkemotor;58;60;nei',
		]);
		expect((await authed('/api/referrers/daily?from=2026-11-01&to=2026-11-02&category=x')).status).toBe(400);
	});

	it('gives the referrers of one category, and refuses an unknown one', async () => {
		const searchResponse = await authed('/api/referrers?from=2026-11-01&to=2026-11-02&category=search');
		const search = await searchResponse.json<{ rows: { host: string }[] }>();
		expect(search.rows.map((r) => r.host)).toEqual(['www.google.com']);
		const response = await authed('/api/referrers?from=2026-11-01&to=2026-11-02&category=ai&format=csv');
		expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="henvisninger_2026-11-01_2026-11-02_ai.csv"');
		expect((await response.text()).trim().split('\r\n')).toHaveLength(2);
		expect((await authed('/api/referrers?from=2026-11-01&to=2026-11-02&category=toString')).status).toBe(400);
	});

	describe('sections', () => {
		beforeEach(async () => {
			await env.DB.prepare(
				`INSERT INTO page_views VALUES
				('2026-11-02', '/veiledning/', 8, 6, 8, 6),
				('2026-11-02', '/veiledning/bruke-ki/', 20, 15, 18, 14),
				('2026-11-02', '/veiledning/bruke-ki/steg-1/', 5, 4, 5, 4),
				('2026-11-04', '/veiledning/bruke-ki/steg-2/', 3, 3, 1, 1),
				('2026-11-02', '/veiledning/personvern/', 40, 30, 2, 2),
				('2026-11-02', '/veiledning-x/', 100, 100, 100, 100),
				('2026-11-02', '/veiledning0/', 100, 100, 100, 100)`,
			).run();
		});

		it('sums each part one level down, and tells subsections from single pages', async () => {
			const body = await (await authed('/api/sections?from=2026-11-01&to=2026-11-04&prefix=%2Fveiledning%2F')).json();
			expect(body).toEqual({
				from: '2026-11-01',
				to: '2026-11-04',
				prefix: '/veiledning/',
				rows: [
					{ path: '/veiledning/bruke-ki/', views: 28, visits: 22, human_views: 24, human_visits: 19, pages: 3, section: 1, language: 'nb' },
					{ path: '/veiledning/', views: 8, visits: 6, human_views: 8, human_visits: 6, pages: 1, section: 0, language: 'nb' },
					{ path: '/veiledning/personvern/', views: 40, visits: 30, human_views: 2, human_visits: 2, pages: 1, section: 0, language: 'nb' },
				],
			});
		});

		it('ranks by views with bots when asked, and starts at the top of the site', async () => {
			const withBots = await (await authed('/api/sections?from=2026-11-02&to=2026-11-02&prefix=%2Fveiledning%2F&sort=all')).json<{ rows: { path: string }[] }>();
			expect(withBots.rows.map((r) => r.path)).toEqual(['/veiledning/personvern/', '/veiledning/bruke-ki/', '/veiledning/']);

			const top = await (await authed('/api/sections?from=2026-11-01&to=2026-11-04')).json<{ rows: { path: string; pages: number; section: number }[] }>();
			expect(top.rows.map((r) => [r.path, r.pages, r.section])).toEqual([
				['/', 1, 0],
				['/veiledning-x/', 1, 0],
				['/veiledning0/', 1, 0],
				['/veiledning/', 5, 1],
				['/artikler/', 1, 0],
				['/eksempler/', 1, 1],
			]);
		});

		it('gives a section per day, with all its pages added up', async () => {
			const body = await (await authed('/api/daily?from=2026-11-02&to=2026-11-04&section=%2Fveiledning%2Fbruke-ki%2F')).json<{ rows: object[] }>();
			expect(body.rows).toEqual([
				{ date: '2026-11-02', views: 25, visits: 19, human_views: 23, human_visits: 18, approximate: 0 },
				{ date: '2026-11-04', views: 3, visits: 3, human_views: 1, human_visits: 1, approximate: 0 },
			]);
		});

		it('rejects sections that are not a path ending in a slash', async () => {
			for (const prefix of ['veiledning/', '/veiledning', '']) {
				expect((await authed(`/api/sections?from=2026-11-01&to=2026-11-04&prefix=${encodeURIComponent(prefix)}`)).status).toBe(400);
			}
			expect((await authed('/api/daily?from=2026-11-01&to=2026-11-04&path=%2F&section=%2F')).status).toBe(400);
		});

		it('exports the section as CSV', async () => {
			const text = await (await authed('/api/sections?from=2026-11-01&to=2026-11-04&prefix=%2Fveiledning%2F&format=csv')).text();
			expect(text.split('\r\n')[1]).toBe('/veiledning/bruke-ki/;seksjon;3;bokmål;24;19;28;22');
		});
	});

	describe('målform', () => {
		beforeEach(async () => {
			await env.DB.batch([
				env.DB.prepare(
					`INSERT INTO page_views VALUES
					('2026-11-02', '/veiledning/', 8, 6, 8, 6),
					('2026-11-02', '/veiledning/a/', 20, 15, 18, 14),
					('2026-11-04', '/veiledning/a/steg/', 4, 4, 2, 2),
					('2026-11-02', '/veiledning/b/', 40, 30, 12, 10)`,
				),
				env.DB.prepare(
					`INSERT INTO page_languages VALUES
					('/veiledning/', 'nb', 'veiledninger'), ('/veiledning/a/', 'nn', 'veiledningGuide'),
					('/veiledning/a/steg/', 'nn', 'veiledningSteg'), ('/eksempler/a/', 'nb', 'eksempel')`,
				),
			]);
		});

		const PERIOD = 'from=2026-11-01&to=2026-11-04';

		it('counts the pages marked as nynorsk, and everything else as bokmål', async () => {
			const nn = await (await authed(`/api/pages?${PERIOD}&malform=nn`)).json<{ total: number; rows: { path: string; language: string }[] }>();
			expect(nn.rows.map((r) => [r.path, r.language])).toEqual([
				['/veiledning/a/', 'nn'],
				['/veiledning/a/steg/', 'nn'],
			]);
			const nb = await (await authed(`/api/pages?${PERIOD}&malform=nb`)).json<{ total: number; rows: { path: string; language: string }[] }>();
			expect(nb.rows.map((r) => r.path)).toEqual(['/', '/artikler/', '/veiledning/b/', '/veiledning/', '/eksempler/a/']);
			expect(new Set(nb.rows.map((r) => r.language))).toEqual(new Set(['nb']));
			const all = await (await authed(`/api/pages?${PERIOD}`)).json<{ total: number }>();
			expect(all.total).toBe(nn.total + nb.total);
		});

		it('filters the numbers per day, for the site, a section and a page', async () => {
			const site = await (await authed(`/api/daily?${PERIOD}&malform=nn`)).json<{ rows: { date: string; human_views: number }[] }>();
			expect(site.rows.map((r) => [r.date, r.human_views])).toEqual([
				['2026-11-01', 0],
				['2026-11-02', 18],
				['2026-11-04', 2],
			]);
			const section = await (await authed(`/api/daily?${PERIOD}&malform=nb&section=%2Fveiledning%2F`)).json<{ rows: { human_views: number }[] }>();
			expect(section.rows.map((r) => r.human_views)).toEqual([0, 20, 0]);
			const page = await (await authed(`/api/daily?${PERIOD}&malform=nb&path=%2Fveiledning%2Fa%2F`)).json<{ rows: { human_views: number }[] }>();
			expect(page.rows.map((r) => r.human_views)).toEqual([0, 0, 0]);
		});

		it('gives a subsection the målform its pages share, and none when they differ', async () => {
			await env.DB.prepare(`INSERT INTO page_views VALUES ('2026-11-02', '/veiledning/b/steg/', 1, 1, 1, 1)`).run();
			await env.DB.prepare(`INSERT INTO page_languages VALUES ('/veiledning/b/steg/', 'nn', 'veiledningSteg')`).run();
			const body = await (await authed(`/api/sections?${PERIOD}&prefix=%2Fveiledning%2F`)).json<{ rows: { path: string; language: string | null }[] }>();
			expect(body.rows.map((r) => [r.path, r.language])).toEqual([
				['/veiledning/a/', 'nn'],
				['/veiledning/b/', null],
				['/veiledning/', 'nb'],
			]);
			const nn = await (await authed(`/api/sections?${PERIOD}&prefix=%2Fveiledning%2F&malform=nn`)).json<{ rows: { path: string; pages: number }[] }>();
			expect(nn.rows.map((r) => [r.path, r.pages])).toEqual([
				['/veiledning/a/', 2],
				['/veiledning/b/', 1],
			]);
			const csv = await (await authed(`/api/sections?${PERIOD}&prefix=%2Fveiledning%2F&format=csv`)).text();
			expect(csv.split('\r\n')[2]).toBe('/veiledning/b/;seksjon;2;blandet;13;11;41;31');
		});

		it('tells whether a section has parts in the målform', async () => {
			const parts = async (malform: string) =>
				(await (await authed(`/api/has-parts?${PERIOD}&prefix=%2Fveiledning%2Fa%2F&malform=${malform}`)).json<{ hasParts: boolean }>()).hasParts;
			expect(await parts('nn')).toBe(true);
			expect(await parts('nb')).toBe(false);
		});

		it('sums the page views on nynorsk against the whole site', async () => {
			expect(await (await authed(`/api/malform?${PERIOD}`)).json()).toEqual({
				from: '2026-11-01',
				to: '2026-11-04',
				days: 3,
				views: 419,
				human_views: 242,
				nynorsk_views: 24,
				nynorsk_human_views: 20,
			});
			expect(await (await authed('/api/malform?from=2026-11-03&to=2026-11-03')).json()).toMatchObject({ days: 0, views: 0, nynorsk_views: 0 });
		});

		it('names the målform in the CSV, and in its file name', async () => {
			const response = await authed(`/api/pages?${PERIOD}&malform=nn&format=csv`);
			expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="sider_2026-11-01_2026-11-04_nynorsk.csv"');
			const lines = (await response.text()).split('\r\n');
			expect(lines[0]).toBe('Side;Målform;Sidevisninger uten roboter;Besøk uten roboter;Sidevisninger alle;Besøk alle');
			expect(lines[1]).toBe('/veiledning/a/;nynorsk;18;14;20;15');
		});

		it('rejects a målform it does not know', async () => {
			for (const path of ['/api/daily', '/api/pages', '/api/sections', '/api/has-parts']) {
				expect((await authed(`${path}?${PERIOD}&malform=en`)).status).toBe(400);
			}
		});
	});

	it('exports CSV that Excel with Norwegian settings opens in columns', async () => {
		const response = await authed('/api/daily?from=2026-11-01&to=2026-11-04&format=csv');
		expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
		expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="besok-per-dag_2026-11-01_2026-11-04.csv"');
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		const lines = new TextDecoder().decode(bytes.slice(3)).split('\r\n');
		expect(lines[0]).toBe('Dato;Sidevisninger uten roboter;Besøk uten roboter;Sidevisninger alle;Besøk alle;Anslått');
		expect(lines[1]).toBe('2026-11-01;70;64;110;99;ja');
	});

	it('quotes CSV cells that would break the columns or be read as formulas', async () => {
		await env.DB.prepare(`INSERT INTO page_views VALUES ('2026-11-02', '/a;b"c', 1, 1, 1, 1), ('2026-11-02', '=HYPERLINK("x")', 1, 1, 1, 1)`).run();
		const text = await (await authed('/api/pages?from=2026-11-02&to=2026-11-02&format=csv')).text();
		expect(text).toContain('"/a;b""c";bokmål;1;1;1;1');
		expect(text).toContain(`"'=HYPERLINK(""x"")";bokmål;1;1;1;1`);
	});

	it('rejects periods that are not valid dates', async () => {
		for (const query of ['', '?from=2026-11-01', '?from=2026-13-01&to=2026-11-02', '?from=2026-11-05&to=2026-11-01', "?from=2026-11-01'&to=2026-11-02"]) {
			expect((await authed(`/api/daily${query}`)).status).toBe(400);
		}
	});

	it('answers 404 for unknown API paths', async () => {
		expect((await authed('/api/nothing')).status).toBe(404);
	});
});

describe('referrerCategory', () => {
	it.each([
		['', 'direct'],
		['www.google.com', 'search'],
		['www.google.no', 'search'],
		['no.search.yahoo.com', 'search'],
		['www.bing.com', 'search'],
		['com.google.android.googlequicksearchbox', 'search'],
		['search.brave.com', 'search'],
		['yandex.com', 'search'],
		['www.yandex.no', 'search'],
		['com.google.android.gm', 'other'],
		['chatgpt.com', 'ai'],
		['gemini.google.com', 'ai'],
		['www.perplexity.ai', 'ai'],
		['copilot.cloud.microsoft', 'ai'],
		['www.linkedin.com', 'social'],
		['lnkd.in', 'social'],
		['com.linkedin.android', 'social'],
		['t.co', 'social'],
		['www.digdir.no', 'public'],
		['www.regjeringen.no', 'public'],
		['www.oslo.kommune.no', 'public'],
		['www.vestlandfylke.fylkeskommune.no', 'public'],
		['data.norge.no', 'public'],
		['login.idporten.no', 'public'],
		['ki.norge.no', 'internal'],
		['cms.ki.norge.no', 'internal'],
		['notkommune.no', 'other'],
		['notgoogle.com', 'other'],
		['google.com.evil.example', 'other'],
	])('%s is %s', (host, category) => {
		expect(referrerCategory(host, 'ki.norge.no')).toBe(category);
	});
});
