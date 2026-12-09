import { type ReferrerCategory, referrerCategory } from './referrers';

// Days Cloudflare had already thinned out when they were collected (about 1 in 13 against about 1.5 for fresh days).
const APPROXIMATE_SAMPLE_INTERVAL = 5;
const DEFAULT_PAGE_LIMIT = 100;
const MAX_PAGE_LIMIT = 1000;

class BadRequest extends Error {}

export async function handleApi(request: Request, env: Env): Promise<Response> {
	const url = new URL(request.url);
	const csv = url.searchParams.get('format') === 'csv';
	try {
		switch (url.pathname) {
			case '/api/coverage':
				return json(await coverage(env.DB));
			case '/api/daily': {
				const { from, to } = period(url);
				const path = url.searchParams.get('path');
				const section = url.searchParams.get('section');
				if (path !== null && section !== null) throw new BadRequest('Bruk enten path eller section, ikke begge');
				const rows = await daily(env.DB, from, to, path === null ? (section === null ? null : sectionRange(section)) : { from: path, to: path });
				return csv
					? csvResponse(`sidevisninger-per-dag_${from}_${to}.csv`, DAILY_COLUMNS, rows)
					: json({ from, to, rows });
			}
			case '/api/pages': {
				const { from, to } = period(url);
				const search = url.searchParams.get('q')?.trim() ?? '';
				const withBots = url.searchParams.get('sort') === 'all';
				if (csv) return csvResponse(`sider_${from}_${to}.csv`, PAGE_COLUMNS, (await pages(env.DB, from, to, search, withBots)).rows);
				return json({ from, to, ...(await pages(env.DB, from, to, search, withBots, pageLimit(url))) });
			}
			case '/api/sections': {
				const { from, to } = period(url);
				const prefix = url.searchParams.get('prefix') ?? '/';
				const rows = await sections(env.DB, from, to, sectionRange(prefix), url.searchParams.get('sort') === 'all');
				return csv
					? csvResponse(`seksjoner_${from}_${to}.csv`, SECTION_COLUMNS, rows)
					: json({ from, to, prefix, rows });
			}
			case '/api/has-parts': {
				const { from, to } = period(url);
				const prefix = url.searchParams.get('prefix') ?? '/';
				return json({ from, to, prefix, hasParts: await hasParts(env.DB, from, to, prefix) });
			}
			case '/api/referrers': {
				const { from, to } = period(url);
				const category = referrerCategoryParam(url);
				const rows = (await referrers(env.DB, from, to, env.ANALYTICS_HOST)).filter((r) => category === null || r.category === category);
				return csv
					? csvResponse(`henvisninger_${from}_${to}${category === null ? '' : `_${category}`}.csv`, REFERRER_COLUMNS, rows)
					: json({ from, to, rows });
			}
			case '/api/referrers/daily': {
				const { from, to } = period(url);
				const category = referrerCategoryParam(url);
				const rows = (await referrersDaily(env.DB, from, to, env.ANALYTICS_HOST)).filter(
					(r) => category === null || r.category === category,
				);
				return csv
					? csvResponse(`henvisninger-per-dag_${from}_${to}${category === null ? '' : `_${category}`}.csv`, REFERRER_DAILY_COLUMNS, rows)
					: json({ from, to, rows });
			}
			default:
				return new Response('Ikke funnet', { status: 404 });
		}
	} catch (error) {
		if (error instanceof BadRequest) return new Response(error.message, { status: 400 });
		throw error;
	}
}

function period(url: URL): { from: string; to: string } {
	const from = url.searchParams.get('from') ?? '';
	const to = url.searchParams.get('to') ?? '';
	if (!isDate(from) || !isDate(to)) throw new BadRequest('from og to må være datoer på formen ÅÅÅÅ-MM-DD');
	if (from > to) throw new BadRequest('from må være før to');
	return { from, to };
}

function isDate(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const time = Date.parse(`${value}T00:00:00Z`);
	return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

function pageLimit(url: URL): number {
	const value = url.searchParams.get('limit');
	if (value === null || value === '') return DEFAULT_PAGE_LIMIT;
	const limit = Number(value);
	if (!Number.isInteger(limit) || limit < 1) throw new BadRequest('limit må være et helt tall større enn 0');
	return Math.min(limit, MAX_PAGE_LIMIT);
}

const SUMS = 'SUM(views) AS views, SUM(visits) AS visits, SUM(human_views) AS human_views, SUM(human_visits) AS human_visits';

// Paths in the range ?3 to ?4: one path, or a section.
function within(column: string, range: PathRange): string {
	if (range.prefix === undefined) return `${column} = ?3`;
	return `${column} ${range.belowPrefix ? '>' : '>='} ?3 AND ${column} < ?4`;
}

// The page views in the period (?1 to ?2) that count toward the range, as the given columns grouped by `group`, or
// ungrouped without it.
// A page or section is read one collected day at a time, so SQLite looks its addresses up by the primary key
// (date, path) instead of reading every address in the period; CROSS JOIN keeps the days as the outer loop.
function viewsTo(range: PathRange | null, columns: string, group?: string): string {
	const groupBy = group ? ` GROUP BY ${group}` : '';
	if (range === null || (range.prefix === '/' && !range.belowPrefix)) {
		return `SELECT ${columns} FROM page_views WHERE date BETWEEN ?1 AND ?2${groupBy}`;
	}
	return `SELECT ${columns} FROM (SELECT p.* FROM collected_days d CROSS JOIN page_views p ON p.date = d.date AND ${within('p.path', range)} WHERE d.date BETWEEN ?1 AND ?2)${groupBy}`;
}

interface PathRange {
	from: string;
	to: string;
	// Set for a section: the part of the path before what is grouped.
	prefix?: string;
	belowPrefix?: boolean;
}

// A section is every path that starts with its prefix. Paths end in '/', so ending the range just below the next
// character after '/' ('0') covers them all and lets SQLite read them as a range of the primary key.
function sectionRange(prefix: string): PathRange {
	if (!prefix.startsWith('/') || !prefix.endsWith('/') || prefix.length > 2000) {
		throw new BadRequest('En seksjon må begynne og slutte med /');
	}
	return { from: prefix, to: `${prefix.slice(0, -1)}0`, prefix };
}

async function coverage(db: D1Database) {
	const row = await db
		.prepare(
			`SELECT MIN(date) AS first, MAX(date) AS last, COUNT(*) AS days,
			MAX(CASE WHEN sample_interval > ?1 THEN date END) AS lastApproximate
			FROM collected_days`,
		)
		.bind(APPROXIMATE_SAMPLE_INTERVAL)
		.first<{ first: string | null; last: string | null; days: number; lastApproximate: string | null }>();
	return row ?? { first: null, last: null, days: 0, lastApproximate: null };
}

interface DailyRow {
	date: string;
	views: number;
	visits: number;
	human_views: number;
	human_visits: number;
	approximate: number;
}

// Days that were collected but where the page had no views count as 0; days not collected are left out.
async function daily(db: D1Database, from: string, to: string, paths: PathRange | null): Promise<DailyRow[]> {
	const { results } = await db
		.prepare(
			`SELECT c.date, COALESCE(SUM(p.views), 0) AS views, COALESCE(SUM(p.visits), 0) AS visits,
				COALESCE(SUM(p.human_views), 0) AS human_views, COALESCE(SUM(p.human_visits), 0) AS human_visits,
				c.sample_interval > ?5 AS approximate
			FROM collected_days c LEFT JOIN (${viewsTo(paths, `date, ${SUMS}`, 'date')}) p ON p.date = c.date
			WHERE c.date BETWEEN ?1 AND ?2 GROUP BY c.date ORDER BY c.date`,
		)
		.bind(from, to, paths?.from ?? null, paths?.to ?? null, APPROXIMATE_SAMPLE_INTERVAL)
		.all<DailyRow>();
	return results;
}

interface PageRow {
	path: string;
	views: number;
	visits: number;
	human_views: number;
	human_visits: number;
}

const order = (withBots: boolean) => (withBots ? 'views DESC, human_views DESC' : 'human_views DESC, views DESC');

async function pages(db: D1Database, from: string, to: string, search: string, withBots: boolean, limit?: number) {
	const { results } = await db
		.prepare(
			`SELECT path, views, visits, human_views, human_visits, COUNT(*) OVER () AS total
			FROM (${viewsTo(null, `path, ${SUMS}`, 'path')})
			WHERE ?5 = '' OR instr(lower(path), lower(?5)) > 0
			ORDER BY ${order(withBots)}, path ${limit === undefined ? '' : 'LIMIT ?6'}`,
		)
		.bind(from, to, null, null, search, ...(limit === undefined ? [] : [limit]))
		.all<PageRow & { total: number }>();
	return { total: results[0]?.total ?? 0, rows: results.map(({ total, ...row }) => row) };
}

interface SectionRow extends PageRow {
	pages: number;
	section: number;
}

// One row per part of the section one level down: a subsection with all its pages, a single page, or the
// section's own page, which has the prefix as its path.
async function sections(db: D1Database, from: string, to: string, range: PathRange, withBots: boolean): Promise<SectionRow[]> {
	const { results } = await db
		.prepare(
			`WITH p AS (
				SELECT substr(path, ?5) AS rest, ${SUMS}
				FROM (${viewsTo(range, 'path, views, visits, human_views, human_visits')})
				GROUP BY path
			)
			SELECT substr(?3, 1, ?5 - 1) || CASE instr(rest, '/') WHEN 0 THEN rest ELSE substr(rest, 1, instr(rest, '/')) END AS path,
				${SUMS}, COUNT(*) AS pages, MAX(instr(rest, '/') BETWEEN 1 AND length(rest) - 1) AS section
			FROM p GROUP BY 1 ORDER BY ${order(withBots)}, path`,
		)
		.bind(from, to, range.from, range.to, (range.prefix ?? range.from).length + 1)
		.all<SectionRow>();
	return results;
}

// Whether sections() would give more than the prefix's own page. Nothing is grouped, so SQLite stops at the first
// page view below the prefix instead of summing the whole section.
async function hasParts(db: D1Database, from: string, to: string, prefix: string): Promise<boolean> {
	const range = { ...sectionRange(prefix), belowPrefix: true };
	const row = await db
		.prepare(`SELECT EXISTS (${viewsTo(range, '1')}) AS found`)
		.bind(from, to, range.from, range.to)
		.first<{ found: number }>();
	return Boolean(row?.found);
}

function referrerCategoryParam(url: URL): ReferrerCategory | null {
	const category = url.searchParams.get('category');
	if (category !== null && !Object.hasOwn(CATEGORY_NAMES, category)) throw new BadRequest('Ukjent kategori');
	return category as ReferrerCategory | null;
}

async function referrers(db: D1Database, from: string, to: string, site: string) {
	const { results } = await db
		.prepare(
			`SELECT referrer_host AS host, SUM(views) AS views, SUM(human_views) AS human_views
			FROM referrer_views WHERE date BETWEEN ? AND ?
			GROUP BY referrer_host ORDER BY human_views DESC, views DESC, referrer_host`,
		)
		.bind(from, to)
		.all<{ host: string; views: number; human_views: number }>();
	return results.map((r) => ({ ...r, category: referrerCategory(r.host, site) }));
}

const KNOWN_CATEGORIES = ['internal', 'direct', 'search', 'ai', 'public', 'social'] as const satisfies readonly ReferrerCategory[];

interface ReferrerDailyRow {
	date: string;
	approximate: number;
	category: ReferrerCategory;
	views: number;
	human_views: number;
}

// The categories are decided in TypeScript, so the sites in the period are put in categories first, and SQLite is
// given those that are not 'other' to sum by. A year has a few thousand sites, of which a few hundred are not 'other'.
async function referrersDaily(db: D1Database, from: string, to: string, site: string): Promise<ReferrerDailyRow[]> {
	const { results: hosts } = await db
		.prepare('SELECT DISTINCT referrer_host AS host FROM referrer_views WHERE date BETWEEN ? AND ?')
		.bind(from, to)
		.all<{ host: string }>();
	const known = hosts.map((h) => [h.host, referrerCategory(h.host, site)]).filter(([, category]) => category !== 'other');
	// An IN list per category lets SQLite look each host up in an index it builds once, where a join on json_each
	// would scan the list for every row: about three times faster over a year.
	const which = KNOWN_CATEGORIES.map((c) => `WHEN r.referrer_host IN (SELECT host FROM m WHERE category = '${c}') THEN '${c}'`).join(' ');
	const { results } = await db
		.prepare(
			`WITH m(host, category) AS (SELECT value ->> 0, value ->> 1 FROM json_each(?3))
			SELECT c.date, c.sample_interval > ?4 AS approximate, CASE ${which} ELSE 'other' END AS category,
				SUM(r.views) AS views, SUM(r.human_views) AS human_views
			FROM collected_days c JOIN referrer_views r ON r.date = c.date
			WHERE c.date BETWEEN ?1 AND ?2
			GROUP BY c.date, 3 ORDER BY c.date, 3`,
		)
		.bind(from, to, JSON.stringify(known), APPROXIMATE_SAMPLE_INTERVAL)
		.all<ReferrerDailyRow>();
	return results;
}

function json(body: unknown): Response {
	return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
}

type Column<T> = [header: string, value: (row: T) => string | number];

const DAILY_COLUMNS: Column<DailyRow>[] = [
	['Dato', (r) => r.date],
	['Sidevisninger uten roboter', (r) => r.human_views],
	['Innganger uten roboter', (r) => r.human_visits],
	['Sidevisninger alle', (r) => r.views],
	['Innganger alle', (r) => r.visits],
	['Anslått', (r) => (r.approximate ? 'ja' : 'nei')],
];
const PAGE_COLUMNS: Column<PageRow>[] = [
	['Side', (r) => r.path],
	['Sidevisninger uten roboter', (r) => r.human_views],
	['Innganger uten roboter', (r) => r.human_visits],
	['Sidevisninger alle', (r) => r.views],
	['Innganger alle', (r) => r.visits],
];
const SECTION_COLUMNS: Column<SectionRow>[] = [
	['Seksjon eller side', (r) => r.path],
	['Type', (r) => (r.section ? 'seksjon' : 'side')],
	['Antall sider', (r) => r.pages],
	...PAGE_COLUMNS.slice(1),
];
const CATEGORY_NAMES = {
	internal: 'Lenke på nettstedet selv',
	direct: 'Direkte eller ukjent',
	search: 'Søkemotor',
	ai: 'KI-assistent',
	public: 'Offentlig sektor',
	social: 'Sosiale medier',
	other: 'Andre',
};
const REFERRER_COLUMNS: Column<{ host: string; category: keyof typeof CATEGORY_NAMES; views: number; human_views: number }>[] = [
	['Henvisende nettsted', (r) => r.host || '(ingen)'],
	['Kategori', (r) => CATEGORY_NAMES[r.category]],
	['Sidevisninger uten roboter', (r) => r.human_views],
	['Sidevisninger alle', (r) => r.views],
];
const REFERRER_DAILY_COLUMNS: Column<ReferrerDailyRow>[] = [
	['Dato', (r) => r.date],
	['Kategori', (r) => CATEGORY_NAMES[r.category]],
	['Sidevisninger uten roboter', (r) => r.human_views],
	['Sidevisninger alle', (r) => r.views],
	['Anslått', (r) => (r.approximate ? 'ja' : 'nei')],
];

// Semicolons and a byte order mark, so Excel with Norwegian settings opens the file in columns and reads æøå right.
function csvResponse<T>(filename: string, columns: Column<T>[], rows: T[]): Response {
	const cell = (value: string | number) => {
		// A leading = + - or @ would make Excel read the cell as a formula; paths and hosts come from the requests.
		const text = typeof value === 'string' && /^[=+\-@]/.test(value) ? `'${value}` : String(value);
		return /[";\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
	};
	const lines = [columns.map(([h]) => cell(h)).join(';'), ...rows.map((r) => columns.map(([, v]) => cell(v(r))).join(';'))];
	return new Response(`﻿${lines.join('\r\n')}\r\n`, {
		headers: {
			'Content-Type': 'text/csv; charset=utf-8',
			'Content-Disposition': `attachment; filename="${filename}"`,
			'Cache-Control': 'no-store',
		},
	});
}
