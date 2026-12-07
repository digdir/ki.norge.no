// What the pages of the statistics share: number and date formats, the period and bots filters, tables and the menu.

export const numberFormat = new Intl.NumberFormat('nb-NO');
export const compactFormat = new Intl.NumberFormat('nb-NO', { notation: 'compact', maximumFractionDigits: 1 });
export const percentFormat = new Intl.NumberFormat('nb-NO', { style: 'percent', maximumFractionDigits: 1 });
export const pointsFormat = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 1 });
export const dayFormat = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const longDayFormat = new Intl.DateTimeFormat('nb-NO', {
	weekday: 'short',
	day: 'numeric',
	month: 'short',
	year: 'numeric',
	timeZone: 'UTC',
});
export const fullDayFormat = new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const $ = (id) => document.getElementById(id);

// ---------- dates ----------

export function addDays(date, days) {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}
export function daysBetween(from, to) {
	return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
export function datesIn(from, to) {
	const dates = [];
	for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
	return dates;
}
export const asDate = (date) => new Date(`${date}T00:00:00Z`);

// ---------- data ----------

export async function getJson(path, params) {
	const response = await fetch(`${path}?${new URLSearchParams(params)}`);
	if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
	return response.json();
}

export function setError(message) {
	$('error').textContent = message;
	$('error').hidden = !message;
}

// ---------- period and bots ----------

// `state` holds coverage, from, to and bots for the page that uses these.
function applyPreset(state) {
	const preset = $('preset').value;
	const custom = preset === 'custom';
	$('from-field').hidden = !custom;
	$('to-field').hidden = !custom;
	const { first, last } = state.coverage;
	if (custom) {
		state.from = $('from').value || state.from;
		state.to = $('to').value || state.to;
		return;
	}
	state.to = last;
	if (preset === 'all') state.from = first;
	else if (preset === 'ytd') state.from = `${last.slice(0, 4)}-01-01`;
	else state.from = addDays(last, -(Number(preset) - 1));
	if (state.from < first) state.from = first;
	$('from').value = state.from;
	$('to').value = state.to;
}

export function readPeriod(params) {
	const from = params.get('from');
	const to = params.get('to');
	if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
		$('preset').value = 'custom';
		$('from').value = from;
		$('to').value = to;
	} else if (params.get('periode')) {
		$('preset').value = params.get('periode');
		if (!$('preset').value) $('preset').value = '30';
	}
	$('bots').checked = params.get('roboter') === 'ja';
}

export function writePeriod(params, state) {
	if ($('preset').value === 'custom') {
		params.set('from', state.from);
		params.set('to', state.to);
	} else if ($('preset').value !== '30') params.set('periode', $('preset').value);
	if (state.bots) params.set('roboter', 'ja');
}

export function replaceUrl(params) {
	const query = params.toString();
	history.replaceState(null, '', query ? `?${query}` : location.pathname);
	updateMenu();
}

// Reads which days there are numbers for and sets up the period and bots filters, which call onChange, or onBots for
// the bots filter when given. Answers false when there are no numbers to show.
export async function startPeriod(state, onChange, onBots = onChange) {
	try {
		state.coverage = await getJson('/api/coverage', {});
	} catch (error) {
		setError(`Kunne ikke hente tallene. ${error.message}`);
		return false;
	}
	const { first, last, days } = state.coverage;
	if (!days) {
		$('coverage').textContent = 'Det er ikke samlet inn noen tall ennå.';
		return false;
	}
	$('coverage').textContent =
		`Tall for ${numberFormat.format(days)} dager, fra ${fullDayFormat.format(asDate(first))} til ${fullDayFormat.format(asDate(last))}. Oppdateres hver natt.`;
	for (const input of [$('from'), $('to')]) {
		input.min = first;
		input.max = last;
	}
	state.bots = $('bots').checked;
	applyPreset(state);
	const changed = () => {
		applyPreset(state);
		onChange();
	};
	for (const input of [$('preset'), $('from'), $('to')]) input.addEventListener('change', changed);
	$('bots').addEventListener('change', () => {
		state.bots = $('bots').checked;
		onBots();
	});
	$('filters').addEventListener('submit', (event) => event.preventDefault());
	return true;
}

// ---------- menu ----------

// The menu takes the period and the bots choice along to the other pages; what only one page has stays behind.
function updateMenu() {
	const current = new URLSearchParams(location.search);
	const shared = new URLSearchParams();
	for (const name of ['periode', 'from', 'to', 'roboter']) {
		const value = current.get(name);
		if (value) shared.set(name, value);
	}
	const query = shared.toString();
	for (const link of document.querySelectorAll('.menu a')) {
		link.href = `${link.pathname}${query ? `?${query}` : ''}`;
	}
}
updateMenu();

// ---------- DOM ----------

export function el(tag, className = '', text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}
export function headRow(headers, numeric) {
	const thead = document.createElement('thead');
	const tr = document.createElement('tr');
	for (const [i, h] of headers.entries()) {
		const th = el('th', numeric[i] ? 'num' : '', h);
		th.scope = 'col';
		tr.append(th);
	}
	thead.append(tr);
	return thead;
}
export function bodyRow(cells) {
	const tr = document.createElement('tr');
	for (const [text, className, label] of cells) tr.append(labelled(el('td', className, text), label));
	return tr;
}
// Shown before the value when a narrow screen lays the table out as a list.
export function labelled(cell, label) {
	if (label) cell.dataset.label = label;
	return cell;
}
// Lets a long address wrap after a slash rather than in the middle of a word.
export function breakablePath(path) {
	const fragment = document.createDocumentFragment();
	for (const [i, part] of path.split('/').entries()) {
		if (i > 0) fragment.append('/', document.createElement('wbr'));
		fragment.append(part);
	}
	return fragment;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function svgEl(tag, attributes = {}) {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
	return node;
}

// ---------- line chart ----------

// One point per day from `from` to `to`, or per entry in `dates` when given, such as the start of each week. `rows`
// have a `date` matching those, and `approximate` to shade it. `format` writes a value, and `xLabel` and `tipLabel`
// name a point on the axis and in the readout.
export function lineChart(
	container,
	{
		from,
		to,
		dates = datesIn(from, to),
		rows,
		series,
		label,
		format = numberFormat.format,
		xLabel = (d) => dayFormat.format(asDate(d)),
		tipLabel = (d) => longDayFormat.format(asDate(d)),
	},
) {
	container.replaceChildren();
	container.removeAttribute('tabindex');
	if (rows.length === 0) {
		container.append(el('p', 'empty', 'Ingen tall for denne perioden.'));
		return;
	}
	const legend = el('ul', 'legend');
	for (const s of series) {
		const item = el('li');
		const key = el('span', 'key-line');
		key.style.background = s.color;
		item.append(key, document.createTextNode(s.name));
		legend.append(item);
	}
	container.append(legend);

	const byDate = new Map(rows.map((r) => [r.date, r]));
	const width = Math.max(container.clientWidth, 300);
	const height = 260;
	const margin = { top: 8, right: 104, bottom: 28, left: 52 };
	const plotW = width - margin.left - margin.right;
	const plotH = height - margin.top - margin.bottom;
	const step = dates.length > 1 ? plotW / (dates.length - 1) : plotW;
	const x = (i) => margin.left + (dates.length > 1 ? i * step : plotW / 2);
	// Shares are below 1, so only an all-zero chart falls back to a top of 1.
	const max = Math.max(0, ...rows.flatMap((r) => series.map((s) => s.value(r)))) || 1;
	const { ticks, top } = niceTicks(max);
	const y = (v) => margin.top + plotH - (v / top) * plotH;

	const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label });

	const bandW = Math.max(step, 2);
	for (const [i, d] of dates.entries()) {
		if (byDate.get(d)?.approximate) {
			const left = Math.max(margin.left, x(i) - bandW / 2);
			const right = Math.min(margin.left + plotW, x(i) + bandW / 2);
			svg.append(svgEl('rect', { class: 'approx', x: left, y: margin.top, width: Math.max(right - left, 2), height: plotH }));
		}
	}

	const grid = svgEl('g', { class: 'grid' });
	const axis = svgEl('g', { class: 'axis' });
	for (const t of ticks) {
		if (t > 0) grid.append(svgEl('line', { x1: margin.left, x2: margin.left + plotW, y1: y(t), y2: y(t) }));
		const text = svgEl('text', { x: margin.left - 8, y: y(t) + 4, 'text-anchor': 'end' });
		text.textContent = format === numberFormat.format && top >= 10_000 ? compactFormat.format(t) : format(t);
		axis.append(text);
	}
	const labelEvery = Math.max(1, Math.ceil(dates.length / Math.max(2, Math.floor(plotW / 80))));
	for (let i = 0; i < dates.length; i += labelEvery) {
		const text = svgEl('text', { x: x(i), y: height - 6, 'text-anchor': 'middle' });
		text.textContent = xLabel(dates[i]);
		axis.append(text);
	}
	svg.append(grid, svgEl('line', { class: 'baseline', x1: margin.left, x2: margin.left + plotW, y1: y(0), y2: y(0) }), axis);

	const ends = [];
	for (const s of series) {
		let d = '';
		let pen = false;
		let last = null;
		for (const [i, date] of dates.entries()) {
			const row = byDate.get(date);
			if (!row) {
				pen = false;
				continue;
			}
			d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.value(row)).toFixed(1)}`;
			pen = true;
			last = { i, v: s.value(row) };
		}
		svg.append(svgEl('path', { class: 'series', d, stroke: s.color }));
		if (last) ends.push({ name: s.name, color: s.color, x: x(last.i), y: y(last.v) });
	}
	// End labels only where they stay clear of each other; the legend names the lines either way.
	const labelsFit = ends.every((a, i) => ends.every((b, j) => i === j || Math.abs(a.y - b.y) >= 16));
	if (labelsFit) {
		for (const e of ends) {
			svg.append(svgEl('circle', { class: 'dot', cx: e.x, cy: e.y, r: 4, fill: e.color }));
			const text = svgEl('text', { class: 'end-label', x: e.x + 8, y: e.y + 4 });
			text.textContent = e.name;
			svg.append(text);
		}
	}

	const hover = svgEl('g', { visibility: 'hidden' });
	const crosshair = svgEl('line', { class: 'crosshair', y1: margin.top, y2: margin.top + plotH });
	const dots = series.map((s) => svgEl('circle', { class: 'dot', r: 4, fill: s.color }));
	hover.append(crosshair, ...dots);
	svg.append(hover);
	const hit = svgEl('rect', { x: margin.left - step / 2, y: margin.top, width: plotW + step, height: plotH, fill: 'transparent' });
	svg.append(hit);
	container.append(svg);

	let current = -1;
	const show = (i, anchor) => {
		current = Math.max(0, Math.min(dates.length - 1, i));
		const row = byDate.get(dates[current]);
		hover.setAttribute('visibility', 'visible');
		crosshair.setAttribute('x1', x(current));
		crosshair.setAttribute('x2', x(current));
		for (const [k, s] of series.entries()) {
			dots[k].setAttribute('visibility', row ? 'visible' : 'hidden');
			if (row) {
				dots[k].setAttribute('cx', x(current));
				dots[k].setAttribute('cy', y(s.value(row)));
			}
		}
		const tip = $('tooltip');
		const head = el('div', 'tooltip-date', tipLabel(dates[current]) + (row?.approximate ? ' · anslag' : ''));
		const lines = row
			? series.map((s) => {
					const line = el('div', 'tooltip-row');
					const key = el('span', 'key-line');
					key.style.background = s.color;
					line.append(key, el('strong', '', format(s.value(row))), el('span', '', s.name));
					return line;
				})
			: [el('div', 'tooltip-row', 'Ingen tall her')];
		tip.replaceChildren(head, ...lines);
		tip.hidden = false;
		const box = svg.getBoundingClientRect();
		const px = box.left + (x(current) / width) * box.width;
		const py = anchor ?? box.top + (margin.top / height) * box.height;
		const tipW = tip.offsetWidth;
		tip.style.left = `${px + 14 + tipW > window.innerWidth ? px - 14 - tipW : px + 14}px`;
		tip.style.top = `${Math.max(8, py)}px`;
	};
	const hide = () => {
		hover.setAttribute('visibility', 'hidden');
		$('tooltip').hidden = true;
	};
	hit.addEventListener('pointermove', (event) => {
		const box = svg.getBoundingClientRect();
		const sx = ((event.clientX - box.left) / box.width) * width;
		show(Math.round((sx - margin.left) / (dates.length > 1 ? step : 1)), event.clientY - 20);
	});
	hit.addEventListener('pointerleave', hide);
	container.tabIndex = 0;
	container.onkeydown = (event) => {
		if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
			event.preventDefault();
			show(current < 0 ? dates.length - 1 : current + (event.key === 'ArrowRight' ? 1 : -1));
		} else if (event.key === 'Escape') hide();
	};
	container.onblur = hide;
}

function niceTicks(max) {
	const rough = max / 4;
	const magnitude = 10 ** Math.floor(Math.log10(rough));
	const stepSize = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough);
	const top = Math.ceil(max / stepSize) * stepSize;
	const ticks = [];
	for (let t = 0; t <= top + stepSize / 2; t += stepSize) ticks.push(t);
	return { ticks, top };
}
