import contentRoutes from '../../../shared/content-routes.json';
import { chunks, pagePath, ROWS_PER_STATEMENT } from './store';

// Reads the målform of every page from the CMS's Delivery API, by the address the page has on the site.

const PAGE_SIZE = 500;
// The site has about a hundred pages; this stops a mistake from turning into a flood.
const MAX_REQUESTS = 20;
const ROUTES: Record<string, string> = contentRoutes.routes;

export type Language = 'nb' | 'nn';

export interface CmsPage {
	path: string;
	language: Language;
	contentType: string;
}

interface Item {
	id: string;
	contentType: string;
	route?: { path?: string };
	properties?: { slug?: unknown; erNynorsk?: unknown };
}

export async function fetchPages(cmsUrl: string): Promise<CmsPage[]> {
	const items: Item[] = [];
	for (let skip = 0, requests = 0; ; skip += PAGE_SIZE) {
		if (requests++ >= MAX_REQUESTS) throw new Error(`Stopped after ${MAX_REQUESTS} requests to the CMS`);
		const url = new URL('/umbraco/delivery/api/v2/content', cmsUrl);
		// Creation dates don't change when a page is edited, and new pages come last, so the pages already read stay put.
		const query = { sort: 'createDate:asc', take: String(PAGE_SIZE), skip: String(skip), fields: 'properties[slug,erNynorsk]' };
		for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
		const response = await fetch(url, { headers: { 'User-Agent': 'stats-kinorgeportal' } });
		if (!response.ok) throw new Error(`The CMS answered ${response.status} to ${url.pathname}${url.search}`);
		const page = (await response.json()) as { total: number; items: Item[] };
		items.push(...page.items);
		if (page.items.length === 0 || skip + PAGE_SIZE >= page.total) break;
	}
	return sitePages(items);
}

// The site's addresses come from shared/content-routes.json, as in the frontend, not from the CMS's own routes:
// an article lives at /artikler/{slug} wherever it sits in the content tree.
export function sitePages(items: Item[]): CmsPage[] {
	const byRoute = new Map(items.flatMap((item) => (item.route?.path ? [[item.route.path, item]] : [])));
	const pages = new Map<string, CmsPage>();
	for (const item of items) {
		const pattern = ROUTES[item.contentType];
		if (pattern === undefined) continue;
		let missing = false;
		const path = pattern.replace(/\{([a-zA-Z][a-zA-Z0-9]*)(?:\.slug)?\}/g, (_match, key: string) => {
			const slug = (key === 'slug' ? item : ancestor(item, key, byRoute))?.properties?.slug;
			if (typeof slug !== 'string' || slug === '') missing = true;
			return String(slug ?? '');
		});
		// A page without a slug has no address on the site either.
		if (missing) continue;
		const sitePath = pagePath(path);
		if (pages.has(sitePath)) continue;
		pages.set(sitePath, { path: sitePath, language: item.properties?.erNynorsk === true ? 'nn' : 'nb', contentType: item.contentType });
	}
	return [...pages.values()];
}

// The nearest item above in the CMS's tree with the given content type.
function ancestor(item: Item, contentType: string, byRoute: Map<string, Item>): Item | undefined {
	const segments = (item.route?.path ?? '').split('/').filter(Boolean);
	for (let length = segments.length - 1; length >= 0; length--) {
		const candidate = byRoute.get(length === 0 ? '/' : `/${segments.slice(0, length).join('/')}/`);
		if (candidate?.contentType === contentType) return candidate;
	}
	return undefined;
}

// Rows are only written when something changed, so an hour where nothing did costs reads only.
export async function savePages(db: D1Database, pages: CmsPage[]): Promise<number> {
	const statements = chunks(pages, ROWS_PER_STATEMENT).map((chunk) =>
		db
			.prepare(
				`INSERT INTO page_languages (path, language, content_type)
				SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?1) WHERE true
				ON CONFLICT (path) DO UPDATE SET language = excluded.language, content_type = excluded.content_type
				WHERE language IS NOT excluded.language OR content_type IS NOT excluded.content_type`,
			)
			.bind(JSON.stringify(chunk.map((p) => [p.path, p.language, p.contentType]))),
	);
	if (statements.length === 0) return 0;
	const results = await db.batch(statements);
	return results.reduce((total, r) => total + (r.meta.changes ?? 0), 0);
}

export async function syncLanguages(db: D1Database, cmsUrl: string): Promise<{ pages: number; nynorsk: number; changed: number }> {
	const pages = await fetchPages(cmsUrl);
	// An empty answer is more likely a fault in the CMS than a site without pages, and would change nothing anyway.
	if (pages.length === 0) throw new Error('The CMS listed no pages');
	const changed = await savePages(db, pages);
	return { pages: pages.length, nynorsk: pages.filter((p) => p.language === 'nn').length, changed };
}
