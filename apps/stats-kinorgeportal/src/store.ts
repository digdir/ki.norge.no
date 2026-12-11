import type { DayCounts } from './analytics';

// Rows go in as one JSON parameter per statement, since D1 allows only 100 bound parameters per query.
export const ROWS_PER_STATEMENT = 500;

export async function collectedDays(db: D1Database, from: string): Promise<Set<string>> {
	const { results } = await db
		.prepare('SELECT date FROM collected_days WHERE date >= ?')
		.bind(from)
		.all<{ date: string }>();
	return new Set(results.map((r) => r.date));
}

export async function saveDay(db: D1Database, date: string, counts: DayCounts, now: Date): Promise<void> {
	const pages = new Map<string, [number, number, number, number]>();
	const add = (path: string, i: number, views: number, visits: number) => {
		const row = pages.get(pagePath(path)) ?? [0, 0, 0, 0];
		row[i] += views;
		row[i + 1] += visits;
		pages.set(pagePath(path), row);
	};
	for (const p of counts.pages) add(p.path, 0, p.views, p.visits);
	for (const p of counts.humanPages) add(p.path, 2, p.views, p.visits);
	const referrers = new Map<string, [number, number]>();
	for (const r of counts.referrers) referrers.set(r.referrerHost, [r.views, 0]);
	for (const r of counts.humanReferrers) {
		const row = referrers.get(r.referrerHost) ?? [0, 0];
		row[1] = r.views;
		referrers.set(r.referrerHost, row);
	}

	const statements: D1PreparedStatement[] = [];
	for (const chunk of chunks([...pages], ROWS_PER_STATEMENT)) {
		statements.push(
			db
				.prepare(
					`INSERT INTO page_views (date, path, views, visits, human_views, human_visits)
					SELECT ?1, value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4 FROM json_each(?2)`,
				)
				.bind(date, JSON.stringify(chunk.map(([path, n]) => [path, ...n]))),
		);
	}
	for (const chunk of chunks([...referrers], ROWS_PER_STATEMENT)) {
		statements.push(
			db
				.prepare(
					`INSERT INTO referrer_views (date, referrer_host, views, human_views)
					SELECT ?1, value ->> 0, value ->> 1, value ->> 2 FROM json_each(?2)`,
				)
				.bind(date, JSON.stringify(chunk.map(([host, n]) => [host, ...n]))),
		);
	}
	statements.push(
		db
			.prepare('INSERT INTO collected_days (date, collected_at, sample_interval) VALUES (?, ?, ?)')
			.bind(date, now.toISOString(), counts.sampleInterval),
	);
	// A batch runs as one transaction, so a day is either stored in full or not at all.
	await db.batch(statements);
}

// The site answers both /hjelp and /hjelp/ without redirecting, so they are counted as one page, by the address it links to.
export function pagePath(path: string): string {
	const last = path.slice(path.lastIndexOf('/') + 1);
	return last === '' || last.includes('.') ? path : `${path}/`;
}

export function chunks<T>(items: T[], size: number): T[][] {
	const result: T[][] = [];
	for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
	return result;
}
