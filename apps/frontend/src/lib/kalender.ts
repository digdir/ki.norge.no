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

// Range-aware date label. Single day gives { day: "16" }, multi-day gives { day: "16. — 17" }.
// EventCard renders "{day}. {month}" + year, so day has no trailing period.
// month and year always belong to the end date. When the range crosses a month (or year),
// the start month (and year) goes into day, e.g. "31. mai — 1" + "juni" + "2027".
export function formatHendelseDato(startIso: string, endIso?: string): { day: string; month: string; year: string } {
  if (!startIso) return { day: '', month: '', year: '' };
  const start = new Date(startIso);
  const day = String(start.getDate());
  const month = MANEDER[start.getMonth()] ?? '';
  const year = String(start.getFullYear());
  if (isFlerDager(startIso, endIso)) {
    const end = new Date(endIso!);
    const endDay = end.getDate();
    const endMonth = MANEDER[end.getMonth()] ?? '';
    const endYear = String(end.getFullYear());
    if (endYear !== year) {
      return { day: `${day}. ${month} ${year} — ${endDay}`, month: endMonth, year: endYear };
    }
    if (endMonth !== month) {
      return { day: `${day}. ${month} — ${endDay}`, month: endMonth, year };
    }
    return { day: `${day}. — ${endDay}`, month, year };
  }
  return { day, month, year };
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
  day: string;
  month: string;
  year: string;
  time: string;
  timeNote?: string;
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
  const dato = formatHendelseDato(h.startDato, h.sluttDato);
  return {
    href: clickable ? eventHref(h) : undefined,
    title: variant === 'featured' ? '' : h.tittel,
    description: variant === 'featured' ? '' : (h.ingress || ''),
    tags: parseMerkelapp(h.type),
    day: dato.day,
    month: dato.month,
    year: dato.year,
    time: h.tid || '',
    timeNote: isFlerDager(h.startDato, h.sluttDato) ? 'Arrangement over flere dager' : undefined,
    location: h.sted || '',
    erNynorsk: h.erNynorsk,
  };
}

// An event fetched from digdir.no has its page there.
export function eventHref(h: Kalenderhendelse): string {
  return digdirEventUrl(h.digdirLenke)
    ?? buildUrlForContent({ contentType: 'kalenderhendelse', properties: { slug: h.slug } }, []);
}

// The date on the event's own page. Startdato is optional in the CMS, since events fetched from
// digdir.no get theirs from there, so an event without one shows no date rather than "Invalid Date".
export function fullDateLabel(iso: string | undefined): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  return new Date(iso).toLocaleDateString('nb-NO', { day: 'numeric', month: 'long', year: 'numeric' });
}

// The CMS does not stop a publish without Startdato, since editors check events in preview.
// Such an event has its own page, but is left out of the calendar and the front page, which
// the page alone does not show, so preview says so.
export function missingDatePreviewNotice(h: Pick<Kalenderhendelse, 'startDato'>, isPreview: boolean): string | null {
  if (!isPreview || fullDateLabel(h.startDato)) return null;
  return 'Arrangementet har ingen startdato, så det vises ikke i kalenderen eller på forsiden. Fyll ut Startdato før du publiserer.';
}
