import { buildUrlForContent, type Kalenderhendelse } from './umbraco';
import { digdirEventUrl } from './digdir-events';

// Norwegian month names. We use a fixed table (not toLocaleString('nb-NO'))
// because ICU locale data is not guaranteed to be available on Cloudflare Workers,
// and toLocaleString can then fall back to English names.
const MANEDER = [
  'januar', 'februar', 'mars', 'april', 'mai', 'juni',
  'juli', 'august', 'september', 'oktober', 'november', 'desember',
];

// Merkelapp (alias still "type") is a comma-separated list,
// e.g. "Frokostseminar, Offentlig". Each item becomes a label on the card.
export function parseMerkelapp(value?: string): string[] {
  return (value || '').split(',').map(t => t.trim()).filter(Boolean);
}

export function isFlerDager(startIso: string, endIso?: string): boolean {
  if (!endIso) return false;
  const s = new Date(startIso);
  const e = new Date(endIso);
  return e.getTime() > s.getTime() && e.toDateString() !== s.toDateString();
}

// A no-break space before the dash keeps it from starting a line.
const NBSP = '\u00a0';
const EN_DASH = '\u2013';

// The date or period of an event, written as Språkrådet recommends:
// "7. oktober 2026", "16.–17. juni 2026", "31. mai – 1. juni 2027" and
// "31. desember 2026 – 10. januar 2027".
// A period over a month or year boundary comes back as two parts, the first ending in the
// dash. EventDate keeps each part together, so a long period wraps after the dash first.
export function formatHendelseDato(startIso: string, endIso?: string): string[] {
  if (!startIso) return [];
  const { start, end } = eventPeriod(startIso, endIso);
  if (start.getFullYear() !== end.getFullYear()) {
    return [`${fullDate(start)}${NBSP}${EN_DASH}`, fullDate(end)];
  }
  const days = eventDays(start, end);
  return [...days.slice(0, -1), `${days.at(-1)} ${end.getFullYear()}`];
}

export interface EventDateBox {
  days: string[];
  year: string;
}

// The same date or period for the narrow date box, which has the year on a line of its own:
// "31. desember –", "10. januar" and "2026–2027". The days are split into parts as above.
export function formatEventDateBox(startIso: string, endIso?: string): EventDateBox {
  if (!startIso) return { days: [], year: '' };
  const { start, end } = eventPeriod(startIso, endIso);
  const years = [...new Set([start.getFullYear(), end.getFullYear()])];
  return { days: eventDays(start, end), year: years.join(EN_DASH) };
}

// A single day is a period that starts and ends on the same day.
function eventPeriod(startIso: string, endIso?: string): { start: Date; end: Date } {
  const start = new Date(startIso);
  return { start, end: isFlerDager(startIso, endIso) ? new Date(endIso!) : start };
}

// The days and months of a period, without the year.
function eventDays(start: Date, end: Date): string[] {
  if (start === end) return [dayAndMonth(start)];
  if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
    return [`${start.getDate()}.${EN_DASH}${dayAndMonth(end)}`];
  }
  return [`${dayAndMonth(start)}${NBSP}${EN_DASH}`, dayAndMonth(end)];
}

function dayAndMonth(date: Date): string {
  return `${date.getDate()}. ${MANEDER[date.getMonth()] ?? ''}`;
}

function fullDate(date: Date): string {
  return `${dayAndMonth(date)} ${date.getFullYear()}`;
}

// A featured event is pulled out of the past list so it isn't duplicated. If the
// only past event is lifted into the hero box, the tab is empty without anything
// missing, and "Ingen tidligere arrangement" contradicts the box right above. Then we point
// upwards instead, as the upcoming tab already does.
// If the featured event is upcoming, the tab is empty because the archive actually is
// empty, and then the original text should stay.
export function tidligereTomTekst(
  featured: Pick<Kalenderhendelse, 'startDato' | 'sluttDato'> | null | undefined,
  naa: Date,
): string {
  const slutt = featured ? new Date(featured.sluttDato || featured.startDato) : null;
  return slutt && slutt < naa
    ? 'Det tidligere arrangementet er vist øverst på siden.'
    : 'Ingen tidligere arrangement.';
}

export interface EventCardData {
  href?: string;
  title: string;
  description: string;
  tags: string[];
  date: string[];
  dateBox: EventDateBox;
  time: string;
  location: string;
  erNynorsk?: boolean;
}

// Shared mapping from event to EventCard props. Used by the front page, the calendar list
// and the featured box, so the three cannot drift apart.
// The featured variant shows the title as <h2> and the ingress as a paragraph OUTSIDE the card,
// which is why title/description are left out there (rendered empty, EventCard hides them).
export function hendelseTilEventCard(
  h: Kalenderhendelse,
  opts: { variant?: 'featured' | 'kort'; clickable?: boolean } = {},
): EventCardData {
  const { variant = 'kort', clickable = true } = opts;
  return {
    href: clickable ? eventHref(h) : undefined,
    title: variant === 'featured' ? '' : h.tittel,
    description: variant === 'featured' ? '' : (h.ingress || ''),
    tags: parseMerkelapp(h.type),
    date: formatHendelseDato(h.startDato, h.sluttDato),
    dateBox: formatEventDateBox(h.startDato, h.sluttDato),
    time: h.tid || '',
    location: h.sted || '',
    erNynorsk: h.erNynorsk,
  };
}

// An event fetched from digdir.no has its page there.
export function eventHref(h: Kalenderhendelse): string {
  return digdirEventUrl(h.digdirLenke)
    ?? buildUrlForContent({ contentType: 'kalenderhendelse', properties: { slug: h.slug } }, []);
}
