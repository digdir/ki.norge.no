import {
	$,
	addDays,
	asDate,
	bodyRow,
	dayFormat,
	daysBetween,
	el,
	fullDayFormat,
	getJson,
	headRow,
	lineChart,
	longDayFormat,
	numberFormat,
	percentFormat,
	readPeriod,
	replaceUrl,
	setError,
	startPeriod,
	writePeriod,
} from './common.js';

const CATEGORIES = [
	{ key: 'search', name: 'Søkemotor', color: 'var(--series-1)', darkText: false },
	{ key: 'ai', name: 'KI-assistent', color: 'var(--series-2)', darkText: false },
	{ key: 'public', name: 'Offentlig sektor', color: 'var(--series-3)', darkText: false },
	{ key: 'social', name: 'Sosiale medier', color: 'var(--series-6)', darkText: false },
	{ key: 'direct', name: 'Direkte eller ukjent', color: 'var(--series-4)', darkText: true },
	{ key: 'other', name: 'Andre', color: 'var(--series-5)', darkText: false },
];
const HOST_LIMIT = 50;
// The site has far more traffic on weekdays, so longer periods are shown per week, where that evens out.
const WEEKS_AFTER_DAYS = 62;
// Two significant digits, so the small shares of AI assistants show as 0,17 % rather than 0 %.
const shareFormat = new Intl.NumberFormat('nb-NO', { style: 'percent', maximumSignificantDigits: 2 });

const state = { coverage: null, from: '', to: '', bots: false, category: '', measure: 'andel', allHosts: false };
let loadToken = 0;
// The answers keep the period they were asked for, so drawing them again cannot mix them with a newer choice.
let last = null;

const value = (r) => (state.bots ? r.views : r.human_views);
// AI assistants are a small share for now, and "0 %" would read as none at all.
const share = (part, whole) => (!whole ? '' : part > 0 && part / whole < 0.0005 ? 'under 0,1 %' : percentFormat.format(part / whole));
const shownCategories = () => (state.category ? CATEGORIES.filter((c) => c.key === state.category) : CATEGORIES);

function readUrl() {
	const params = new URLSearchParams(location.search);
	readPeriod(params);
	const category = params.get('kategori');
	state.category = CATEGORIES.some((c) => c.key === category) ? category : '';
	$('category').value = state.category;
	state.measure = params.get('vis') === 'antall' ? 'antall' : 'andel';
	document.querySelector(`input[name="measure"][value="${state.measure}"]`).checked = true;
}

function writeUrl() {
	const params = new URLSearchParams();
	writePeriod(params, state);
	if (state.category) params.set('kategori', state.category);
	if (state.measure === 'antall') params.set('vis', 'antall');
	replaceUrl(params);
}

async function load() {
	const token = ++loadToken;
	writeUrl();
	setError('');
	if (!state.from || !state.to || state.from > state.to) {
		// The token drops an answer still on its way, so it will not end the loading itself.
		for (const card of document.querySelectorAll('.card')) card.classList.remove('loading');
		setError('Velg en fra-dato som er før til-datoen.');
		return;
	}
	for (const card of document.querySelectorAll('.card')) card.classList.add('loading');
	try {
		const period = { from: state.from, to: state.to };
		const [hosts, daily] = await Promise.all([getJson('/api/referrers', period), getJson('/api/referrers/daily', period)]);
		if (token !== loadToken) return;
		last = { ...period, rows: hosts.rows, daily: daily.rows };
		render();
	} catch (error) {
		if (token === loadToken) setError(`Kunne ikke hente tallene. ${error.message}`);
	} finally {
		if (token === loadToken) for (const card of document.querySelectorAll('.card')) card.classList.remove('loading');
	}
}

function render() {
	// Links from one page on the site to another are not a way in, so they are counted apart from the rest.
	const rows = last.rows.filter((r) => r.category !== 'internal');
	const internal = last.rows.filter((r) => r.category === 'internal').reduce((t, r) => t + value(r), 0);
	const total = rows.reduce((t, r) => t + value(r), 0);
	renderCategories(rows, total, internal);
	renderTrend();
	renderHosts(rows, total);
	const csv = { from: last.from, to: last.to, format: 'csv' };
	if (state.category) csv.category = state.category;
	$('referrers-csv').href = `/api/referrers?${new URLSearchParams(csv)}`;
	$('trend-csv').href = `/api/referrers/daily?${new URLSearchParams(csv)}`;
}

function renderCategories(rows, total, internal) {
	$('referrers-internal').hidden = internal === 0;
	$('referrers-internal').textContent =
		`I tillegg kom ${numberFormat.format(internal)} sidevisninger (${share(internal, total + internal)} av alle) fra lenker på ki.norge.no selv. De er ikke med her.`;
	const byCategory = CATEGORIES.map((c) => ({ ...c, value: rows.filter((r) => r.category === c.key).reduce((t, r) => t + value(r), 0) }));

	const container = $('referrer-bar');
	container.replaceChildren();
	if (total === 0) {
		container.append(el('p', 'empty', 'Ingen tall for denne perioden.'));
		return;
	}
	const bar = el('div', 'segbar');
	bar.setAttribute('role', 'img');
	bar.setAttribute(
		'aria-label',
		`Fordeling av sidevisninger utenfra etter hvor de kom fra: ${byCategory.map((c) => `${c.name} ${share(c.value, total)}`).join(', ')}`,
	);
	container.append(bar);
	const barWidth = container.clientWidth || 600;
	for (const c of byCategory) {
		if (c.value === 0) continue;
		const part = c.value / total;
		// The whole distribution stays in view when one category is chosen, with that one picked out.
		const block = el('div', [c.darkText ? 'dark-text' : '', state.category && state.category !== c.key ? 'dimmed' : ''].join(' ').trim());
		block.style.flex = `${part} 1 0`;
		block.style.background = c.color;
		block.title = `${c.name}: ${numberFormat.format(c.value)} (${share(c.value, total)})`;
		const text = percentFormat.format(part);
		// A block too narrow for its label shows none; the legend carries the number.
		if (part * barWidth > text.length * 8 + 14) block.textContent = text;
		bar.append(block);
	}
	// Choosing a category in the legend chooses it for the whole page; choosing it again shows them all.
	const legend = el('div', 'chips');
	legend.setAttribute('role', 'group');
	legend.setAttribute('aria-label', 'Velg kategori');
	for (const c of byCategory) {
		const chip = el('label', 'ds-chip');
		const input = el('input', 'ds-input');
		input.type = 'checkbox';
		input.value = c.key;
		input.checked = state.category === c.key;
		input.addEventListener('change', () => {
			setCategory(input.checked ? c.key : '');
			// The legend is drawn anew, so focus goes to the same chip in the new one.
			container.querySelector(`input[value="${c.key}"]`)?.focus();
		});
		const key = el('span', 'key-box');
		key.style.background = c.color;
		key.setAttribute('aria-hidden', 'true');
		chip.append(input, key, `${c.name}: ${numberFormat.format(c.value)}`);
		legend.append(chip);
	}
	container.append(legend);
}

// ---------- over time ----------

const weekStart = (date) => addDays(date, -((asDate(date).getUTCDay() + 6) % 7));
// ISO 8601: week 1 is the week with the year's first Thursday.
function weekNumber(date) {
	const thursday = asDate(addDays(weekStart(date), 3));
	const firstThursday = asDate(addDays(weekStart(`${thursday.getUTCFullYear()}-01-04`), 3));
	return 1 + Math.round((thursday - firstThursday) / (7 * 86_400_000));
}

// One point per day, or per week from Monday for long periods, with each category's page views from outside.
function trendPoints(weekly) {
	const points = new Map();
	for (const r of last.daily) {
		if (r.category === 'internal') continue;
		const key = weekly ? weekStart(r.date) : r.date;
		let point = points.get(key);
		if (!point) {
			point = { date: key, approximate: 0, total: 0, days: new Set() };
			points.set(key, point);
		}
		point[r.category] = (point[r.category] ?? 0) + value(r);
		point.total += value(r);
		point.days.add(r.date);
		if (r.approximate) point.approximate = 1;
	}
	return [...points.values()];
}

function renderTrend() {
	const { from, to } = last;
	const weekly = daysBetween(from, to) > WEEKS_AFTER_DAYS;
	const points = trendPoints(weekly);
	const daysWithNumbers = new Map(points.map((p) => [p.date, p.days.size]));
	const byShare = state.measure === 'andel';
	const series = shownCategories().map((c) => ({
		name: c.name,
		color: c.color,
		value: (p) => (byShare ? (p.total ? (p[c.key] ?? 0) / p.total : 0) : (p[c.key] ?? 0)),
	}));
	const format = byShare ? shareFormat.format : numberFormat.format;
	const weekName = (monday) => {
		const first = monday < from ? from : monday;
		const end = addDays(monday, 6) > to ? to : addDays(monday, 6);
		const dates = first === end ? fullDayFormat.format(asDate(end)) : `${dayFormat.format(asDate(first))}–${fullDayFormat.format(asDate(end))}`;
		// A week cut short by the period, or with days not collected, would otherwise read as a drop in traffic.
		const days = daysWithNumbers.get(monday) ?? 0;
		return `Uke ${weekNumber(monday)}, ${dates}${days > 0 && days < 7 ? ` (${days} av 7 dager har tall)` : ''}`;
	};
	const unit = weekly ? 'uke' : 'dag';
	$('trend-summary').textContent =
		(byShare ? `Hver kategoris andel av sidevisningene utenfra, per ${unit}.` : `Sidevisninger fra hver kategori, per ${unit}.`) +
		(weekly ? ' Perioder over to måneder vises per uke, fra mandag til søndag, fordi det er mye mer trafikk på hverdager.' : '');
	const weeks = [];
	if (weekly) for (let w = weekStart(from); w <= to; w = addDays(w, 7)) weeks.push(w);
	lineChart($('trend-chart'), {
		from,
		to,
		...(weekly ? { dates: weeks, xLabel: (w) => `uke ${weekNumber(w)}`, tipLabel: weekName } : {}),
		rows: points,
		series,
		format,
		label: `${byShare ? 'Andel' : 'Antall'} sidevisninger utenfra per ${unit} for ${series.map((s) => s.name).join(', ')}. Tallene står i tabellen under.`,
	});
	$('trend-approx-note').hidden = !points.some((p) => p.approximate);
	$('trend-table').replaceChildren(
		headRow([weekly ? 'Uke' : 'Dato', ...series.map((s) => s.name)], [false, ...series.map(() => true)]),
		...[...points]
			.reverse()
			.map((p) =>
				bodyRow([
					[(weekly ? weekName(p.date) : longDayFormat.format(asDate(p.date))) + (p.approximate ? ' (anslag)' : ''), ''],
					...series.map((s) => [format(s.value(p)), 'num']),
				]),
			),
	);
}

// ---------- sites ----------

function renderHosts(rows, total) {
	const names = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.name]));
	const matching = rows
		.filter((r) => value(r) > 0 && (!state.category || r.category === state.category))
		.sort((a, b) => value(b) - value(a));
	const shown = state.allHosts ? matching : matching.slice(0, HOST_LIMIT);
	const inCategory = state.category ? ` i kategorien ${names[state.category]}` : '';
	$('hosts-summary').textContent =
		matching.length === 0
			? `Ingen nettsteder${inCategory} i denne perioden.`
			: `Viser ${numberFormat.format(shown.length)} av ${numberFormat.format(matching.length)} nettsteder${inCategory}, de med flest sidevisninger først. Andelen er av alle sidevisninger utenfra.`;
	$('referrers-table').replaceChildren(
		headRow(['Nettsted', 'Kategori', 'Sidevisninger', 'Andel'], [false, false, true, true]),
		...shown.map((r) =>
			bodyRow([
				[r.host || '(ingen lenke)', 'path'],
				[names[r.category], '', 'Kategori'],
				[numberFormat.format(value(r)), 'num', 'Sidevisninger'],
				[share(value(r), total), 'num', 'Andel'],
			]),
		),
	);
	$('hosts-more').hidden = shown.length >= matching.length;
	$('hosts-more').textContent = `Vis alle ${numberFormat.format(matching.length)}`;
}

function setCategory(category) {
	state.category = category;
	state.allHosts = false;
	$('category').value = category;
	writeUrl();
	if (last) render();
}

async function start() {
	for (const c of CATEGORIES) {
		const option = el('option', '', c.name);
		option.value = c.key;
		$('category').append(option);
	}
	readUrl();
	const started = await startPeriod(
		state,
		() => {
			state.allHosts = false;
			load();
		},
		// The answers have the numbers with and without bots, so changing it needs no new ones.
		() => {
			writeUrl();
			if (last) render();
		},
	);
	if (!started) return;
	$('category').addEventListener('change', () => setCategory($('category').value));
	for (const radio of document.querySelectorAll('input[name="measure"]')) {
		radio.addEventListener('change', () => {
			state.measure = radio.value;
			writeUrl();
			if (last) renderTrend();
		});
	}
	$('hosts-more').addEventListener('click', () => {
		state.allHosts = true;
		render();
	});
	let resizeTimer;
	window.addEventListener('resize', () => {
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(() => last && render(), 150);
	});
	await load();
}

start();
