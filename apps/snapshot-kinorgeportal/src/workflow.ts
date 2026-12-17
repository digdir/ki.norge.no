import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { EXTRA_PATHS } from './extra-paths';
import { createSnapshotId, pagePath, TEST_SNAPSHOT_ID_PREFIX, type SnapshotManifest, type UnlistedLink } from './keys';
import {
	captureNotFoundPage,
	capturePaths,
	chunk,
	cleanupSnapshots,
	emptyCaptureResult,
	findUnlistedLinks,
	MAX_TEST_PAGES,
	parseTestSelection,
	promoteSnapshot,
	readCurrentManifest,
	readSitemapPaths,
	summarizeUnlisted,
	validateManifest,
	writeManifest,
	type CaptureOptions,
	type CaptureResult,
	type NotFoundResult,
	type SnapshotDeps,
} from './snapshot';

export type SnapshotParams = {
	/** "cron" or "manual". Only used for logging and the manifest. */
	trigger?: string;
	/** Test run: only the first `limit` URLs from the sitemap. */
	limit?: number;
	/** Test run: exactly these paths (for example ["/", "/artikler"]). EXTRA_PATHS are not added. */
	paths?: string[];
	/** Promote even if the sitemap shrank a lot since the current snapshot, after content was deliberately removed. */
	allowSmallerSitemap?: boolean;
};

const BATCH_STEP = {
	retries: { limit: 3, delay: '30 seconds', backoff: 'exponential' },
	timeout: '5 minutes',
} as const;

/** Asset files can reference further assets (CSS -> fonts/images, JS module -> imported modules). Follow at most this many levels. */
const MAX_ASSET_ROUNDS = 5;

/** Follow links that are not in the page list at most this many levels away from a listed page. */
const MAX_LINK_ROUNDS = 3;

/**
 * Snapshot of the whole site into R2.
 *
 * Every step.do() result is persisted by Workflows, so a failed or restarted instance resumes where it stopped.
 * Code outside step.do() runs again on every resume and must therefore be deterministic, and step names must not
 * change between deploys while a run may be going.
 *
 * snapshot:current is only moved after the snapshot passes validation, so a bad run (for example while
 * Umbraco is down) never replaces the last good snapshot. A test run (limit or paths) is never promoted and never
 * deletes other snapshots.
 */
export class SnapshotWorkflow extends WorkflowEntrypoint<Env, SnapshotParams> {
	async run(event: WorkflowEvent<SnapshotParams>, step: WorkflowStep) {
		const deps = this.snapshotDeps();
		const selection = readTestSelection(event.payload);
		const isTest = selection !== null;
		const { id, createdAt } = await step.do('create snapshot id', async () => newSnapshotId(isTest));
		const run: CaptureRun = { step, deps, id, batchSize: Number(this.env.BATCH_SIZE), concurrency: Number(this.env.CONCURRENCY) };

		// The full sitemap is read in test runs too, so a test of a few pages does not report the rest of the site as
		// unlisted.
		const sitemapPaths = await step.do('read sitemap', BATCH_STEP, () => readSitemapPaths(deps));
		const plan = planPages(sitemapPaths, selection);
		const seen = new Set<string>(plan.pagePaths);

		const listed = await captureInBatches(run, (batch) => `pages ${batch}`, plan.pagePaths, {
			knownPaths: plan.knownPaths,
			optionalPaths: new Set(EXTRA_PATHS),
		});
		const linkLimit = isTest ? MAX_TEST_PAGES : Number(this.env.LINKED_PAGES_LIMIT);
		const linked = await captureLinkedPages(run, listed, plan.knownPaths, seen, linkLimit);
		const notFound = await step.do('404 page', BATCH_STEP, () => captureNotFoundPage(deps, id));
		const assets = await captureAssets(run, [...listed.assetPaths, ...linked.assetPaths, ...notFound.assetPaths], seen);
		const unlisted = findUnlistedLinks(linked.unlisted, linked.known, linked.redirects);

		const manifest = await step.do('write manifest', async () => {
			const value = buildManifest({
				id,
				createdAt,
				trigger: event.payload?.trigger,
				isTest,
				deps,
				plan,
				listed,
				linked,
				notFound,
				assets,
				unlisted,
			});
			await writeManifest(deps, value, linked.redirects, unlisted, { ...listed.headers, ...linked.headers, ...assets.headers, ...notFound.headers });
			return value;
		});
		const allowSmallerSitemap = isTest || event.payload?.allowSmallerSitemap === true;
		await step.do('validate', async () => this.validate(manifest, deps, allowSmallerSitemap));

		const summary = {
			id,
			test: isTest,
			pages: listed.stored,
			assets: assets.stored,
			failed: manifest.failed.length,
			linked: linked.summary.stored,
			unlisted: unlisted.length,
		};
		if (isTest) return { ...summary, promoted: false };

		const promoted = await step.do('promote', () => promoteSnapshot(deps, { id, createdAt }));
		const deleted = await step.do('cleanup old snapshots', () => cleanupSnapshots(deps, Number(this.env.KEEP_SNAPSHOTS)));
		return { ...summary, promoted, deleted };
	}

	private snapshotDeps(): SnapshotDeps {
		if (!this.env.FRONTEND) {
			// Bound per environment in wrangler.jsonc. Locally, run the frontend with wrangler dev to connect it.
			throw new NonRetryableError('FRONTEND service binding is not configured');
		}
		return { origin: this.env.FRONTEND, bucket: this.env.SNAPSHOTS, kv: this.env.FALLBACK_KV, siteOrigin: this.env.SITE_ORIGIN };
	}

	private async validate(manifest: SnapshotManifest, deps: SnapshotDeps, allowSmallerSitemap: boolean): Promise<void> {
		const current = allowSmallerSitemap ? null : await readCurrentManifest(deps);
		const problem = validateManifest(manifest, Number(this.env.MIN_SUCCESS_RATIO), current);
		// Not retryable: retrying would not change what was captured. The previous snapshot stays current.
		if (problem) throw new NonRetryableError(`Snapshot ${manifest.id} not promoted: ${problem}`);
	}
}

type CaptureRun = {
	step: WorkflowStep;
	deps: SnapshotDeps;
	id: string;
	batchSize: number;
	concurrency: number;
};

type PagePlan = {
	/** Pages taken from the sitemap, or the test selection. */
	sitemapPaths: string[];
	extraPaths: string[];
	pagePaths: string[];
	/** Links to these are not followed or reported as unlisted. */
	knownPaths: ReadonlySet<string>;
};

type LinkedPages = {
	summary: NonNullable<SnapshotManifest['linked']>;
	/** Redirects from listed and linked pages. */
	redirects: Record<string, string>;
	assetPaths: string[];
	/** Known paths plus every linked page that was fetched. */
	known: Set<string>;
	/** Links still not fetched after the last round, mapped to the page they were found on. */
	unlisted: Record<string, string>;
	headers: CaptureResult['headers'];
};

type CapturedAssets = Pick<CaptureResult, 'stored' | 'failed' | 'headers'>;

function readTestSelection(payload: SnapshotParams | undefined): ReturnType<typeof parseTestSelection> {
	try {
		return parseTestSelection(payload);
	} catch (error) {
		throw new NonRetryableError(error instanceof Error ? error.message : String(error));
	}
}

function newSnapshotId(isTest: boolean): { id: string; createdAt: string } {
	const now = new Date();
	return { id: `${isTest ? TEST_SNAPSHOT_ID_PREFIX : ''}${createSnapshotId(now)}`, createdAt: now.toISOString() };
}

function planPages(sitemapPaths: string[], selection: ReturnType<typeof parseTestSelection>): PagePlan {
	const selected = selection?.paths ?? (selection?.limit ? sitemapPaths.slice(0, selection.limit) : sitemapPaths);
	const extraPaths = selection?.paths ? [] : EXTRA_PATHS.filter((path) => !selected.includes(path));
	const pagePaths = [...selected, ...extraPaths];
	return { sitemapPaths: selected, extraPaths, pagePaths, knownPaths: new Set([...sitemapPaths, ...EXTRA_PATHS, ...pagePaths]) };
}

/** Captures `paths` in steps of `batchSize`, named by `stepName`, and adds up their results. */
async function captureInBatches(
	run: CaptureRun,
	stepName: (batch: number) => string,
	paths: string[],
	options?: CaptureOptions,
): Promise<CaptureResult> {
	const total = emptyCaptureResult();
	for (const [index, batch] of chunk(paths, run.batchSize).entries()) {
		const result = await run.step.do(stepName(index + 1), BATCH_STEP, () =>
			capturePaths(run.deps, run.id, batch, run.concurrency, options),
		);
		addCaptureResult(total, result);
	}
	return total;
}

function addCaptureResult(total: CaptureResult, result: CaptureResult): void {
	total.stored += result.stored;
	Object.assign(total.redirects, result.redirects);
	total.failed.push(...result.failed);
	total.assetPaths.push(...result.assetPaths);
	total.unavailable.push(...result.unavailable);
	Object.assign(total.headers, result.headers);
	addLinks(total.unknownLinks, result.unknownLinks);
}

/**
 * Follows internal links that are not in the page list, up to MAX_LINK_ROUNDS levels and `limit` pages in total.
 * This catches pages the sitemap leaves out. Same-site redirect targets are followed like links, so a redirect never ends in a
 * missing page.
 */
async function captureLinkedPages(
	run: CaptureRun,
	listed: CaptureResult,
	knownPaths: ReadonlySet<string>,
	seen: Set<string>,
	limit: number,
): Promise<LinkedPages> {
	const summary: LinkedPages['summary'] = { rounds: 0, candidates: 0, skipped: 0, stored: 0, redirects: 0, failed: [] };
	const redirects = { ...listed.redirects };
	const known = new Set<string>(knownPaths);
	const assetPaths: string[] = [];
	const headers: CaptureResult['headers'] = {};
	let pending = addRedirectTargets({ ...listed.unknownLinks }, redirects);

	for (let round = 1; round <= MAX_LINK_ROUNDS; round++) {
		const candidates = Object.keys(pending)
			.filter((path) => !seen.has(path) && !knownPaths.has(path) && !(path in redirects))
			.sort();
		// Every fetched link ends up as stored, a redirect or a failure.
		const budget = limit - (summary.stored + summary.redirects + summary.failed.length);
		if (candidates.length === 0 || budget <= 0) break;

		const roundPaths = candidates.slice(0, budget);
		for (const path of roundPaths) {
			seen.add(path);
			known.add(path);
		}
		summary.rounds = round;
		summary.candidates += candidates.length;

		const result = await captureInBatches(run, (batch) => `linked round ${round} batch ${batch}`, roundPaths, { knownPaths: known });
		summary.stored += result.stored;
		summary.redirects += Object.keys(result.redirects).length;
		summary.failed.push(...result.failed);
		Object.assign(redirects, result.redirects);
		assetPaths.push(...result.assetPaths);
		Object.assign(headers, result.headers);
		pending = nextRoundLinks(pending, candidates.slice(budget), result);
	}

	summary.skipped = Object.keys(pending).filter((path) => !known.has(path) && !(path in redirects)).length;
	return { summary, redirects, assetPaths, known, unlisted: pending, headers };
}

/** Links over this round's budget stay pending, so they are reported as unlisted if no later round takes them. */
function nextRoundLinks(pending: Record<string, string>, overBudget: string[], result: CaptureResult): Record<string, string> {
	const next: Record<string, string> = {};
	for (const path of overBudget) next[path] = pending[path];
	addLinks(next, result.unknownLinks);
	return addRedirectTargets(next, result.redirects);
}

function addLinks(into: Record<string, string>, links: Record<string, string>): void {
	for (const [link, linkedFrom] of Object.entries(links)) into[link] ??= linkedFrom;
}

function addRedirectTargets(into: Record<string, string>, redirects: Record<string, string>): Record<string, string> {
	for (const [from, target] of Object.entries(redirects)) {
		if (target.startsWith('/')) into[toPagePath(target)] ??= from;
	}
	return into;
}

/** The page a redirect target points at, in the form pages are listed and stored (see pagePath). */
function toPagePath(target: string): string {
	return pagePath(target.split(/[?#]/)[0]);
}

/** Captures the static files pages refer to, and the files those refer to, up to MAX_ASSET_ROUNDS levels. */
async function captureAssets(run: CaptureRun, assetPaths: string[], seen: Set<string>): Promise<CapturedAssets> {
	const captured: CapturedAssets = { stored: 0, failed: [], headers: {} };
	let pending = assetPaths;

	for (let round = 1; round <= MAX_ASSET_ROUNDS; round++) {
		const paths = [...new Set(pending)].filter((path) => !seen.has(path));
		if (paths.length === 0) break;
		paths.forEach((path) => seen.add(path));

		const result = await captureInBatches(run, (batch) => `assets round ${round} batch ${batch}`, paths);
		captured.stored += result.stored;
		captured.failed.push(...result.failed);
		Object.assign(captured.headers, result.headers);
		pending = result.assetPaths;
	}
	return captured;
}

function buildManifest(run: {
	id: string;
	createdAt: string;
	trigger: string | undefined;
	isTest: boolean;
	deps: SnapshotDeps;
	plan: PagePlan;
	listed: CaptureResult;
	linked: LinkedPages;
	notFound: NotFoundResult;
	assets: CapturedAssets;
	unlisted: UnlistedLink[];
}): SnapshotManifest {
	return {
		id: run.id,
		createdAt: run.createdAt,
		completedAt: new Date().toISOString(),
		siteOrigin: run.deps.siteOrigin,
		trigger: run.trigger ?? 'unknown',
		test: run.isTest,
		sitemapUrls: run.plan.sitemapPaths.length,
		extraPaths: run.plan.extraPaths.length,
		unavailable: run.listed.unavailable,
		pages: run.listed.stored,
		linked: run.linked.summary,
		notFoundPages: run.notFound.stored,
		assets: run.assets.stored,
		redirects: Object.keys(run.linked.redirects).length,
		failed: [...run.listed.failed, ...run.notFound.failed, ...run.assets.failed],
		unlisted: summarizeUnlisted(run.unlisted),
	};
}
