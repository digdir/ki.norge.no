import {
	$,
	addDays,
	asDate,
	bodyRow,
	breakablePath,
	daysBetween,
	el,
	fullDayFormat,
	getJson,
	headRow,
	labelled,
	lineChart,
	longDayFormat,
	numberFormat,
	percentFormat,
	pointsFormat,
	readPeriod,
	replaceUrl,
	setError,
	startPeriod,
	writePeriod,
} from './common.js';

const PAGE_LIMIT = 100;
const ROOT = '/';
const SECTION_LIMIT = 50;
// '' is both målformer together.
const LANGUAGE_NAMES = { '': '', nb: ' på bokmål', nn: ' på nynorsk' };

const state = { coverage: null, from: '', to: '', bots: false, malform: '', search: '', limit: PAGE_LIMIT, page: null, section: '/', allSections: false };
// The whole page, the explorer and the pages list each count their requests, so an answer that arrives after a newer
// request for the same part is dropped instead of drawn over it.
let loadToken = 0;
let explorerToken = 0;
let pagesToken = 0;
// The site's numbers per day and the pages list keep the period and målform they were asked for, so the list's shares
// are only drawn against the site total of the same selection.
let lastDaily = null;
let lastPages = null;
let lastExplorer = null;

// ---------- data ----------

const views = (row) => (state.bots ? row.views : row.human_views);
const visits = (row) => (state.bots ? row.visits : row.human_visits);
const nynorskViews = (totals) => (state.bots ? totals.nynorsk_views : totals.nynorsk_human_views);
// Leaves the målform out of the request when it is both, so the API answers for the whole site.
const withMalform = (params, malform = state.malform) => (malform ? { ...params, malform } : params);

// ---------- filters ----------

function readUrl() {
	const params = new URLSearchParams(location.search);
	readPeriod(params);
	const malform = params.get('malform');
	state.malform = malform === 'nb' || malform === 'nn' ? malform : '';
	document.querySelector(`input[name="malform"][value="${state.malform}"]`).checked = true;
	const page = params.get('side');
	const section = params.get('seksjon');
	state.page = page?.startsWith('/') ? page : null;
	state.section = state.page ? parentSection(state.page) : section?.startsWith(ROOT) && section.endsWith('/') ? section : ROOT;
	$('search').value = params.get('sok') ?? '';
	state.search = $('search').value.trim();
}

function urlParams(section = state.section, page = state.page) {
	const params = new URLSearchParams();
	writePeriod(params, state);
	if (state.malform) params.set('malform', state.malform);
	if (state.search) params.set('sok', state.search);
	if (page) params.set('side', page);
	else if (section !== ROOT) params.set('seksjon', section);
	return params;
}

function writeUrl() {
	replaceUrl(urlParams());
}

function viewHref(section, page) {
	const query = urlParams(section, page).toString();
	return query ? `?${query}` : location.pathname;
}

// A real link, so a section or page can be opened in a new tab, that opens it in place on an ordinary click.
function viewLink(content, section, page, title) {
	const link = el('a', 'ds-link');
	link.append(content);
	if (title) link.title = title;
	// The filters may have changed since the link was drawn, so the address is filled in when it is about to be used.
	const update = () => {
		link.href = viewHref(section, page);
	};
	update();
	link.addEventListener('pointerdown', update);
	link.addEventListener('focus', update);
	link.addEventListener('click', (event) => {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		select(section, page);
	});
	return link;
}

// ---------- loading ----------

async function loadAll() {
	const token = ++loadToken;
	const explorerAt = ++explorerToken;
	const pagesAt = ++pagesToken;
	writeUrl();
	setError('');
	if (!state.from || !state.to || state.from > state.to) {
		// The tokens drop the answers still on their way, so they will not end the loading themselves.
		for (const el of document.querySelectorAll('.loading')) el.classList.remove('loading');
		setError('Velg en fra-dato som er før til-datoen.');
		return;
	}
	for (const el of document.querySelectorAll('.tiles, .card')) el.classList.add('loading');
	const period = { from: state.from, to: state.to };
	const length = daysBetween(state.from, state.to);
	const previous = { from: addDays(state.from, -length), to: addDays(state.from, -1) };
	const hasPrevious = previous.from >= state.coverage.first;
	const malform = state.malform;
	try {
		const [daily, prev, totals, prevTotals, pages, explorer] = await Promise.all([
			getJson('/api/daily', withMalform(period, malform)),
			hasPrevious ? getJson('/api/daily', withMalform(previous, malform)) : null,
			getJson('/api/malform', period),
			hasPrevious ? getJson('/api/malform', previous) : null,
			pagesData(),
			explorerData(currentView()),
		]);
		if (token !== loadToken) return;
		renderTiles(daily.rows, prev && prev.rows.length === length ? prev.rows : null, length, totals, prevTotals?.days === length ? prevTotals : null);
		renderDaily({ ...daily, malform });
		// A newer search may have drawn the list before this period's site total was here to share it out by.
		if (pagesAt === pagesToken) renderPages(pages);
		else if (lastPages) renderPages(lastPages);
		if (explorerAt === explorerToken) renderExplorer(explorer);
		setDownloads();
	} catch (error) {
		if (token === loadToken) setError(`Kunne ikke hente tallene. ${error.message}`);
	} finally {
		if (token === loadToken) {
			for (const el of document.querySelectorAll('.loading')) {
				if (el === $('explorer-card') && explorerAt !== explorerToken) continue;
				el.classList.remove('loading');
			}
		}
	}
}

function pageParams(extra = {}) {
	return withMalform({ from: state.from, to: state.to, q: state.search, sort: state.bots ? 'all' : 'human', limit: state.limit, ...extra });
}

async function pagesData() {
	const malform = state.malform;
	return { ...(await getJson('/api/pages', pageParams())), malform };
}

const samePeriod = (a, b) => a.from === b.from && a.to === b.to && a.malform === b.malform;

async function loadPages(failure) {
	const token = ++pagesToken;
	writeUrl();
	try {
		const pages = await pagesData();
		if (token !== pagesToken) return;
		renderPages(pages);
		setDownloads();
	} catch (error) {
		if (token === pagesToken) setError(`${failure} ${error.message}`);
	}
}

// The section a page sits in: /a/b/ is in /a/, and /a/b.pdf too.
function parentSection(path) {
	const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
	return trimmed.slice(0, trimmed.lastIndexOf('/') + 1) || '/';
}

const currentView = () => ({
	from: state.from,
	to: state.to,
	bots: state.bots,
	malform: state.malform,
	page: state.page,
	section: state.section,
});

// The answer keeps the view it was asked for, so drawing it again later, as on a resize, cannot mix it with a newer
// choice of page or section.
async function explorerData(view) {
	const { from, to, bots, malform, page, section } = view;
	if (page) {
		const [daily, parts] = await Promise.all([
			getJson('/api/daily', withMalform({ from, to, path: page }, malform)),
			page.endsWith('/') ? getJson('/api/has-parts', withMalform({ from, to, prefix: page }, malform)) : null,
		]);
		return { view, daily: daily.rows, list: null, hasParts: Boolean(parts?.hasParts) };
	}
	const [list, daily] = await Promise.all([
		getJson('/api/sections', withMalform({ from, to, prefix: section, sort: bots ? 'all' : 'human' }, malform)),
		section === ROOT ? null : getJson('/api/daily', withMalform({ from, to, section }, malform)),
	]);
	return { view, daily: daily?.rows ?? null, list: list.rows, hasParts: false };
}

async function select(section, page) {
	state.section = section;
	state.page = page;
	state.allSections = false;
	writeUrl();
	const token = ++explorerToken;
	const card = $('explorer-card');
	card.classList.add('loading');
	try {
		const data = await explorerData(currentView());
		if (token !== explorerToken) return;
		renderExplorer(data);
		setDownloads();
		// Choosing a page further down, in this list or in the pages list, brings its chart into view.
		if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
	} catch (error) {
		if (token === explorerToken) setError(`Kunne ikke hente tallene. ${error.message}`);
	} finally {
		if (token === explorerToken) card.classList.remove('loading');
	}
}
const openSection = (prefix) => select(prefix, null);
const pageLink = (content, path, title) => viewLink(content, parentSection(path), path, title);

function setDownloads() {
	const params = (extra = {}) => new URLSearchParams(withMalform({ from: state.from, to: state.to, format: 'csv', ...extra }));
	$('daily-csv').href = `/api/daily?${params()}`;
	$('pages-csv').href = `/api/pages?${params({ q: state.search, sort: state.bots ? 'all' : 'human' })}`;
	$('explorer-csv').href = state.page
		? `/api/daily?${params({ path: state.page })}`
		: `/api/sections?${params({ prefix: state.section, sort: state.bots ? 'all' : 'human' })}`;

}

// ---------- tiles ----------

// The share is of the whole site whatever målform is chosen, so it reads the same under each choice.
function nynorskShare(totals) {
	return views(totals) ? nynorskViews(totals) / views(totals) : null;
}

function renderTiles(rows, previousRows, length, totals, previousTotals) {
	const sum = (list, f) => list.reduce((total, row) => total + f(row), 0);
	const collected = rows.length;
	const tiles = [
		{ label: 'Sidevisninger', value: sum(rows, views), previous: previousRows && sum(previousRows, views) },
		{ label: 'Besøk', value: sum(rows, visits), previous: previousRows && sum(previousRows, visits) },
		{
			label: 'Sidevisninger per dag i snitt',
			value: collected ? Math.round(sum(rows, views) / collected) : 0,
			previous: previousRows && Math.round(sum(previousRows, views) / previousRows.length),
		},
		{
			label: 'Andel sidevisninger på nynorsk',
			share: nynorskShare(totals),
			previousShare: previousTotals && nynorskShare(previousTotals),
		},
	];
	const container = $('tiles');
	container.replaceChildren(
		...tiles.map((t) => {
			const tile = el('div', 'ds-card tile');
			tile.dataset.color = 'neutral';
			const isShare = 'share' in t;
			const value = isShare ? (t.share === null ? '–' : percentFormat.format(t.share)) : numberFormat.format(t.value);
			tile.append(el('p', 'tile-label', t.label), el('p', 'tile-value', value));
			let delta = '';
			let direction = '';
			if (collected < length) delta = `${collected} av ${length} dager har tall`;
			else if (isShare) {
				if (t.share === null || t.previousShare === null || t.previousShare === undefined) delta = 'Ingen tall for perioden før å sammenligne med';
				else {
					const points = (t.share - t.previousShare) * 100;
					direction = points >= 0 ? 'up' : 'down';
					delta = `${points >= 0 ? '+' : '−'}${pointsFormat.format(Math.abs(points))} prosentpoeng mot de ${length} dagene før`;
				}
			} else if (t.previous) {
				const change = (t.value - t.previous) / t.previous;
				direction = change >= 0 ? 'up' : 'down';
				delta = `${change >= 0 ? '+' : '−'}${percentFormat.format(Math.abs(change))} mot de ${length} dagene før`;
			} else delta = 'Ingen tall for perioden før å sammenligne med';
			const deltaLine = el('p', 'tile-delta', delta);
			if (direction) deltaLine.dataset.direction = direction;
			tile.append(deltaLine);
			return tile;
		}),
	);
}

// ---------- sections ----------

const lineSeries = () => [
	{ name: 'Sidevisninger', color: 'var(--series-1)', value: views },
	{ name: 'Besøk', color: 'var(--series-2)', value: visits },
];

function renderDaily(daily) {
	lastDaily = daily;
	const { from, to, rows } = daily;
	lineChart($('daily-chart'), {
		from,
		to,
		rows,
		series: lineSeries(),
		label: `Sidevisninger og besøk per dag fra ${fullDayFormat.format(asDate(from))} til ${fullDayFormat.format(asDate(to))}. Tallene står i tabellen under.`,
	});
	$('approx-note').hidden = !rows.some((r) => r.approximate);
	dailyTable($('daily-table'), rows);
}

function dailyTable(table, rows) {
	table.replaceChildren(
		headRow(['Dato', 'Sidevisninger', 'Besøk'], [false, true, true]),
		...[...rows].reverse().map((r) =>
			bodyRow([
				[longDayFormat.format(asDate(r.date)) + (r.approximate ? ' (anslag)' : ''), ''],
				[numberFormat.format(views(r)), 'num'],
				[numberFormat.format(visits(r)), 'num'],
			]),
		),
	);
}

function renderPages(pages) {
	lastPages = pages;
	const { rows, total } = pages;
	const all = lastDaily && samePeriod(lastDaily, pages) ? lastDaily.rows.reduce((t, r) => t + views(r), 0) : 0;
	$('pages-summary').textContent =
		total === 0
			? state.search
				? 'Ingen adresser inneholder det du søkte etter.'
				: 'Ingen sider har tall i denne perioden.'
			: `Viser ${numberFormat.format(rows.length)} av ${numberFormat.format(total)} sider${state.search ? ' som passer søket' : ''}, de mest besøkte først.`;
	const table = $('pages-table');
	table.replaceChildren(
		headRow(['', 'Side', 'Sidevisninger', 'Besøk', 'Andel'], [false, false, true, true, true]),
		...rows.map((r, i) => {
			const tr = document.createElement('tr');
			const pathCell = el('td', 'path');
			pathCell.append(pageLink(breakablePath(r.path), r.path, 'Vis utviklingen for denne siden'));
			if (r.language === 'nn' && !pages.malform) pathCell.append(nynorskTag());
			tr.append(
				el('td', 'rank num', String(i + 1)),
				pathCell,
				labelled(el('td', 'num', numberFormat.format(views(r))), 'Sidevisninger'),
				labelled(el('td', 'num', numberFormat.format(visits(r))), 'Besøk'),
				labelled(el('td', 'num', all ? percentFormat.format(views(r) / all) : ''), 'Andel'),
			);
			return tr;
		}),
	);
	$('pages-more').hidden = rows.length >= total || state.limit >= 1000;
}

function renderExplorer(data) {
	lastExplorer = data;
	const { view, daily, list, hasParts } = data;
	const { page } = view;
	const current = page ?? view.section;
	const root = ROOT;

	// The trail names what the chart below shows; every step above it opens that section.
	const parts = current.slice(root.length).split('/').filter(Boolean);
	const steps = [
		{ name: `ki.norge.no${LANGUAGE_NAMES[view.malform]}`, section: root },
		...parts.map((p, i) => ({ name: p, section: `${root}${parts.slice(0, i + 1).join('/')}/` })),
	];
	if (page === root) steps.push({ name: 'Forsiden' });
	$('explorer-crumbs').replaceChildren(
		...steps.map((step, i) => {
			const item = el('li');
			if (i < steps.length - 1) {
				item.append(viewLink(step.name, step.section, null));
			} else {
				const link = el('a', 'ds-link', step.name);
				link.href = viewHref(view.section, page);
				link.setAttribute('aria-current', 'page');
				item.append(link);
				if (page) item.append(el('span', 'ds-tag crumb-kind', 'side'));
			}
			return item;
		}),
	);

	const chart = $('explorer-chart');
	chart.hidden = !daily;
	$('explorer-details').hidden = !daily;
	if (daily) {
		lineChart(chart, {
			from: view.from,
			to: view.to,
			rows: daily,
			series: lineSeries(),
			label: `Sidevisninger og besøk per dag for ${page ? `siden ${page}` : `alle sidene i ${current}`}. Tallene står i tabellen under.`,
		});
		dailyTable($('explorer-daily-table'), daily);
	}
	$('explorer-parts').hidden = !hasParts;
	$('explorer-parts').textContent = page === root ? 'Vis hele nettstedet' : 'Vis delene av seksjonen';

	const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);
	if (page) {
		$('explorer-summary').textContent = `${page === root ? 'Forsiden' : page} har ${numberFormat.format(sum(daily, views))} sidevisninger og ${numberFormat.format(sum(daily, visits))} besøk i perioden.`;
	} else {
		const pageCount = sum(list, (r) => r.pages);
		$('explorer-summary').textContent =
			list.length === 0
				? 'Ingen sider i denne seksjonen har tall i perioden.'
				: `${current === root ? `Hele nettstedet${LANGUAGE_NAMES[view.malform]}` : current} har ${numberFormat.format(sum(list, views))} sidevisninger og ${numberFormat.format(sum(list, visits))} besøk, fordelt på ${numberFormat.format(pageCount)} ${pageCount === 1 ? 'side' : 'sider'}.`;
	}

	const table = $('sections-table');
	const more = $('sections-more');
	table.hidden = !list;
	more.hidden = true;
	if (!list) return;
	const total = sum(list, views);
	const shown = state.allSections ? list : list.slice(0, SECTION_LIMIT);
	table.replaceChildren(
		headRow(['Seksjon eller side', 'Sidevisninger', 'Besøk', 'Andel', 'Sider'], [false, true, true, true, true]),
		...shown.map((r) => {
			const tr = document.createElement('tr');
			const nameCell = el('td', 'path');
			if (r.section) {
				const chevron = el('span', 'chevron', '›');
				chevron.setAttribute('aria-hidden', 'true');
				const name = document.createDocumentFragment();
				name.append(breakablePath(r.path.slice(current.length)), chevron);
				nameCell.append(viewLink(name, r.path, null, `Vis delene av ${r.path}`));
			} else {
				const name = r.path === current ? (current === root ? 'Forsiden' : 'Seksjonens egen side') : breakablePath(r.path.slice(current.length) || r.path);
				nameCell.append(pageLink(name, r.path, `Vis utviklingen for ${r.path}`));
			}
			if (r.language === 'nn' && !view.malform) nameCell.append(nynorskTag());
			tr.append(
				nameCell,
				labelled(el('td', 'num', numberFormat.format(views(r))), 'Sidevisninger'),
				labelled(el('td', 'num', numberFormat.format(visits(r))), 'Besøk'),
				labelled(el('td', 'num', total ? percentFormat.format(views(r) / total) : ''), 'Andel'),
				labelled(el('td', 'num', numberFormat.format(r.pages)), 'Sider'),
			);
			return tr;
		}),
	);
	more.hidden = state.allSections || list.length <= SECTION_LIMIT;
	more.textContent = `Vis alle ${numberFormat.format(list.length)}`;
}

function nynorskTag() {
	const tag = el('span', 'ds-tag lang-tag', 'Nynorsk');
	tag.dataset.color = 'neutral';
	tag.dataset.size = 'sm';
	return tag;
}

// The section or page that is open stays open, with only the chosen målform counted.
function setMalform(malform) {
	state.malform = malform;
	state.limit = PAGE_LIMIT;
	state.allSections = false;
	loadAll();
}

// ---------- start ----------

async function start() {
	readUrl();
	const started = await startPeriod(state, () => {
		state.limit = PAGE_LIMIT;
		loadAll();
	});
	if (!started) return;

	for (const radio of document.querySelectorAll('input[name="malform"]')) {
		radio.addEventListener('change', () => setMalform(radio.value));
	}
	let searchTimer;
	$('search').addEventListener('input', () => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			state.search = $('search').value.trim();
			state.limit = PAGE_LIMIT;
			loadPages('Kunne ikke søke.');
		}, 250);
	});
	$('pages-more').addEventListener('click', () => {
		state.limit = 1000;
		loadPages('Kunne ikke hente flere sider.');
	});
	$('sections-more').addEventListener('click', () => {
		state.allSections = true;
		if (lastExplorer) renderExplorer(lastExplorer);
	});
	$('explorer-parts').addEventListener('click', () => openSection(state.page));
	let resizeTimer;
	window.addEventListener('resize', () => {
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(() => {
			if (lastDaily) renderDaily(lastDaily);
			if (lastExplorer) renderExplorer(lastExplorer);
		}, 150);
	});
	await loadAll();
}

start();
