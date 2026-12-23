import type { Kalenderhendelse } from './umbraco';

// Calendar events that the editor points to an event on digdir.no. Title, dates and place are
// fetched from digdir.no's JSON:API, and the card links to the event there. digdir.no has two
// node types for events ("Kurs" and "Store kurs"), and the URL does not say which, so both are tried.

const API_BASE = 'https://www.digdir.no/api/content/node';
const NODE_TYPES = ['course', 'coursefront'] as const;
const FIELDS = 'title,field_start_date,field_end_date,field_location,field_city';
const DIGDIR_HOSTS = new Set(['www.digdir.no', 'digdir.no']);
const TIMEOUT_MS = 4000;
// The pages that show events are cached for 10 minutes at the edge, so this mostly
// spares digdir.no when several pages render in the same isolate.
const CACHE_TTL_MS = 10 * 60 * 1000;
const FAILURE_CACHE_TTL_MS = 60 * 1000;

export interface DigdirEventDetails {
  title: string;
  start: string;
  end?: string;
  location?: string;
  city?: string;
}

type FetchFn = typeof fetch;

const cache = new Map<string, { expiresAt: number; details: Promise<DigdirEventDetails | null> }>();

/** The node id at the end of a digdir.no event URL, or null if the link is not one. */
export function digdirNodeId(link: string | undefined): string | null {
  const url = parseDigdirUrl(link);
  if (!url) return null;
  const lastSegment = url.pathname.replace(/\/+$/, '').split('/').pop() ?? '';
  return /^\d+$/.test(lastSegment) ? lastSegment : null;
}

/** The link as an https URL on digdir.no, or null, so that nothing else is linked or redirected to. */
export function digdirEventUrl(link: string | undefined): string | null {
  return parseDigdirUrl(link)?.toString() ?? null;
}

/**
 * Fills in the events that link to digdir.no with the details from there. digdir.no wins for
 * title, dates and place. What the editor wrote is kept as a fallback for when digdir.no does
 * not answer. Events that still have no start date are left out, since they cannot be placed.
 */
export async function withDigdirDetails(
  events: Kalenderhendelse[],
  fetchFn: FetchFn = fetch,
): Promise<Kalenderhendelse[]> {
  const enriched = await Promise.all(events.map((event) => enrichEvent(event, fetchFn)));
  return enriched.filter(hasValidStartDate);
}

export async function fetchDigdirEvent(
  nodeId: string,
  fetchFn: FetchFn = fetch,
  now = Date.now(),
): Promise<DigdirEventDetails | null> {
  const cached = cache.get(nodeId);
  if (cached && cached.expiresAt > now) return cached.details;

  const details = fetchFromApi(nodeId, fetchFn);
  cache.set(nodeId, { expiresAt: now + CACHE_TTL_MS, details });
  if (!(await details)) cache.set(nodeId, { expiresAt: now + FAILURE_CACHE_TTL_MS, details });
  return details;
}

export function clearDigdirEventCache(): void {
  cache.clear();
}

async function enrichEvent(event: Kalenderhendelse, fetchFn: FetchFn): Promise<Kalenderhendelse> {
  const nodeId = digdirNodeId(event.digdirLenke);
  if (!nodeId) return event;
  const details = await fetchDigdirEvent(nodeId, fetchFn);
  return details ? mergeDetails(event, details) : event;
}

function mergeDetails(event: Kalenderhendelse, details: DigdirEventDetails): Kalenderhendelse {
  return {
    ...event,
    tittel: details.title,
    startDato: toOsloLocalDateTime(details.start),
    sluttDato: lastMoment(details) ?? event.sluttDato,
    tid: event.tid || timeRange(details.start, details.end),
    sted: details.location || details.city || event.sted,
  };
}

// An event without a time of day runs from midnight to midnight, so its end is the start of
// the next day. Step back a minute, or a one-day event would show as two days.
function lastMoment(details: DigdirEventDetails): string | undefined {
  if (!details.end) return undefined;
  const allDay = timeRange(details.start, details.end) === undefined;
  const end = allDay ? new Date(Date.parse(details.end) - 60_000).toISOString() : details.end;
  return toOsloLocalDateTime(end);
}

async function fetchFromApi(nodeId: string, fetchFn: FetchFn): Promise<DigdirEventDetails | null> {
  const results = await Promise.all(NODE_TYPES.map((type) => fetchNode(type, nodeId, fetchFn)));
  return results.find((details) => details !== null) ?? null;
}

async function fetchNode(type: string, nodeId: string, fetchFn: FetchFn): Promise<DigdirEventDetails | null> {
  const params = new URLSearchParams({
    'filter[drupal_internal__nid]': nodeId,
    [`fields[node--${type}]`]: FIELDS,
  });
  try {
    const response = await fetchFn(`${API_BASE}/${type}?${params}`, {
      headers: { Accept: 'application/vnd.api+json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return toDetails(await response.json());
  } catch (error) {
    console.error(`[digdir-events] could not fetch ${type} ${nodeId}`, error);
    return null;
  }
}

function toDetails(body: unknown): DigdirEventDetails | null {
  const attributes = (body as { data?: Array<{ attributes?: Record<string, unknown> }> })?.data?.[0]?.attributes;
  const title = text(attributes?.title);
  const start = text(attributes?.field_start_date);
  if (!title || !start || Number.isNaN(Date.parse(start))) return null;
  return {
    title,
    start,
    end: text(attributes?.field_end_date),
    location: text(attributes?.field_location),
    city: text(attributes?.field_city),
  };
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseDigdirUrl(link: string | undefined): URL | null {
  if (!link?.trim()) return null;
  try {
    const url = new URL(link.trim());
    return url.protocol === 'https:' && DIGDIR_HOSTS.has(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

function hasValidStartDate(event: Kalenderhendelse): boolean {
  return !!event.startDato && !Number.isNaN(Date.parse(event.startDato));
}

// Umbraco delivers dates as local Norwegian time without an offset, and the calendar reads them
// that way. digdir.no gives UTC, so convert to the same form.
const osloFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Oslo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function osloParts(iso: string): Record<string, string> {
  return Object.fromEntries(osloFormat.formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
}

export function toOsloLocalDateTime(iso: string): string {
  const p = osloParts(iso);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00`;
}

export function timeRange(startIso: string, endIso?: string): string | undefined {
  const start = osloParts(startIso);
  const startTime = `${start.hour}:${start.minute}`;
  // Events without a time of day start at midnight.
  if (startTime === '00:00') return undefined;
  if (!endIso) return startTime;
  const end = osloParts(endIso);
  return `${startTime}-${end.hour}:${end.minute}`;
}
