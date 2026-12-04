const GRAPHQL_URL = 'https://api.cloudflare.com/client/v4/graphql';
const PAGE_SIZE = 10000;

// Page views as Cloudflare counts them: successful HTML responses to GET requests from clients.
const PAGE_VIEW_FILTER = {
	requestSource: 'eyeball',
	clientRequestHTTPMethodName: 'GET',
	edgeResponseContentTypeName: 'html',
	edgeResponseStatus: 200,
};

// The zone has no bot score (that needs Enterprise Bot Management), so this drops what Cloudflare
// itself classes as bots, plus user agents that say they are one. Unclassified bots still count.
const BOT_USER_AGENTS = [
	'%bot%',
	'%Bot%',
	'%crawler%',
	'%spider%',
	'%Blackbox-Exporter%',
	'%facebookexternalhit%',
	'%HeadlessChrome%',
	'%python-requests%',
	'curl/%',
];
const HUMAN_FILTER = {
	botScoreSrcName_notin: ['verified_bot', 'heuristics', 'cloudflare_service'],
	AND: BOT_USER_AGENTS.map((pattern) => ({ userAgent_notlike: pattern })),
};

export interface AnalyticsConfig {
	token: string;
	zoneId: string;
	host: string;
}

export interface PageCount {
	path: string;
	views: number;
	visits: number;
}

export interface ReferrerCount {
	referrerHost: string;
	views: number;
}

export interface DayCounts {
	// Cloudflare stores a sample of the requests: 1 in this many, on average. It thins out data older than
	// about three weeks to around 1 in 13, so per-page numbers for such days are rough and small pages drop out.
	sampleInterval: number;
	pages: PageCount[];
	humanPages: PageCount[];
	referrers: ReferrerCount[];
	humanReferrers: ReferrerCount[];
}

interface Group {
	count: number;
	sum: { visits: number };
	dimensions: Record<string, string>;
}

export async function fetchDay(config: AnalyticsConfig, date: string): Promise<DayCounts> {
	const day = {
		...PAGE_VIEW_FILTER,
		clientRequestHTTPHost: config.host,
		datetime_geq: `${date}T00:00:00Z`,
		datetime_lt: `${nextDay(date)}T00:00:00Z`,
	};
	const [sampleInterval, pages, humanPages, referrers, humanReferrers] = await Promise.all([
		fetchSampleInterval(config, day),
		fetchGroups(config, day, 'clientRequestPath'),
		fetchGroups(config, { ...day, ...HUMAN_FILTER }, 'clientRequestPath'),
		fetchGroups(config, day, 'clientRefererHost'),
		fetchGroups(config, { ...day, ...HUMAN_FILTER }, 'clientRefererHost'),
	]);
	const toPage = (g: Group) => ({ path: g.dimensions.clientRequestPath, views: g.count, visits: g.sum.visits });
	const toReferrer = (g: Group) => ({ referrerHost: g.dimensions.clientRefererHost, views: g.count });
	return {
		sampleInterval,
		pages: pages.map(toPage),
		humanPages: humanPages.map(toPage),
		referrers: referrers.map(toReferrer),
		humanReferrers: humanReferrers.map(toReferrer),
	};
}

// The API has no cursor, so pages are walked in order of the dimension, each starting after the last value.
async function fetchGroups(config: AnalyticsConfig, filter: object, dimension: string): Promise<Group[]> {
	const groups: Group[] = [];
	let after: string | undefined;
	while (true) {
		const pageFilter = after === undefined ? filter : { ...filter, [`${dimension}_gt`]: after };
		const page = await query<Group>(config, pageFilter, `orderBy: [${dimension}_ASC]`, `count sum { visits } dimensions { ${dimension} }`);
		groups.push(...page);
		if (page.length < PAGE_SIZE) return groups;
		after = page[page.length - 1].dimensions[dimension];
	}
}

async function fetchSampleInterval(config: AnalyticsConfig, filter: object): Promise<number> {
	const [total] = await query<{ avg: { sampleInterval: number } }>(config, filter, '', 'avg { sampleInterval }');
	return total?.avg.sampleInterval ?? 1;
}

async function query<T>(config: AnalyticsConfig, filter: object, orderBy: string, fields: string): Promise<T[]> {
	const response = await fetch(GRAPHQL_URL, {
		method: 'POST',
		headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			query: `query ($zoneTag: string, $filter: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject) {
				viewer { zones(filter: { zoneTag: $zoneTag }) {
					httpRequestsAdaptiveGroups(limit: ${PAGE_SIZE}, filter: $filter, ${orderBy}) { ${fields} }
				} }
			}`,
			variables: { zoneTag: config.zoneId, filter },
		}),
	});
	if (!response.ok) {
		throw new Error(`Cloudflare GraphQL API answered ${response.status}: ${await response.text()}`);
	}
	const body = (await response.json()) as {
		data?: { viewer: { zones: { httpRequestsAdaptiveGroups: T[] }[] } } | null;
		errors?: { message: string }[] | null;
	};
	if (body.errors?.length) {
		throw new Error(`Cloudflare GraphQL API: ${body.errors.map((e) => e.message).join('; ')}`);
	}
	const zone = body.data?.viewer.zones[0];
	if (!zone) throw new Error(`Cloudflare GraphQL API returned no zone ${config.zoneId}; check the token's zone access`);
	return zone.httpRequestsAdaptiveGroups;
}

export function nextDay(date: string): string {
	return addDays(date, 1);
}

export function addDays(date: string, days: number): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}
