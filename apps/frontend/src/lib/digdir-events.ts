import type { Kalenderhendelse } from './umbraco';

// Calendar events that the editor points to an event on digdir.no. Title, dates and place are
// fetched from digdir.no's JSON:API, and the card links to the event there. digdir.no has two
// node types for events ("Kurs" and "Store kurs"), and the URL does not say which, so both are tried.

const API_BASE = 'https://www.digdir.no/api/content/node';
const NODE_TYPES = ['course', 'coursefront'] as const;
const FIELDS = 'title,field_start_date,field_end_date,field_location,field_city';
const DIGDIR_HOSTS = new Set(['www.digdir.no', 'digdir.no']);
const TIMEOUT_MS = 4000;
// Only settled results are kept, as plain data. A Worker request must not await a fetch that
// another request started: if that request ends first, the waiting one never resumes.
// A failure is kept briefly, so an outage on digdir.no costs each isolate one wait a minute.
const FOUND_TTL_MS = 10 * 60 * 1000;
const FAILED_TTL_MS = 60 * 1000;

export interface DigdirEventDetails {
  title: string;
  start: string;
  end?: string;
  location?: string;
  city?: string;
}

/** "missing" is an answer (no such event), "failed" means digdir.no did not answer properly. */
export type DigdirLookup =
  | { kind: 'found'; details: DigdirEventDetails }
  | { kind: 'missing' }
  | { kind: 'failed' };

type FetchFn = typeof fetch;

const cache = new Map<string, { expiresAt: number; lookup: DigdirLookup }>();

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
 * `degraded` says that digdir.no failed for at least one event, so the page must not be cached.
 */
export async function withDigdirDetails(
  events: Kalenderhendelse[],
  fetchFn: FetchFn = fetch,
): Promise<{ events: Kalenderhendelse[]; degraded: boolean }> {
  const results = await Promise.all(events.map((event) => enrichEvent(event, fetchFn)));
  return {
    events: results.map((r) => r.event).filter(hasValidStartDate),
    degraded: results.some((r) => r.failed),
  };
}

export async function lookupDigdirEvent(
  nodeId: string,
  fetchFn: FetchFn = fetch,
  now = Date.now(),
): Promise<DigdirLookup> {
  const cached = cache.get(nodeId);
  if (cached && cached.expiresAt > now) return cached.lookup;

  const lookup = await fetchFromApi(nodeId, fetchFn);
  const ttl = lookup.kind === 'failed' ? FAILED_TTL_MS : FOUND_TTL_MS;
  cache.set(nodeId, { expiresAt: now + ttl, lookup });
  return lookup;
}

export function clearDigdirEventCache(): void {
  cache.clear();
}

async function enrichEvent(
  event: Kalenderhendelse,
  fetchFn: FetchFn,
): Promise<{ event: Kalenderhendelse; failed: boolean }> {
  const nodeId = digdirNodeId(event.digdirLenke);
  if (!nodeId) return { event, failed: false };
  const lookup = await lookupDigdirEvent(nodeId, fetchFn);
  if (lookup.kind === 'found') return { event: mergeDetails(event, lookup.details), failed: false };
  return { event, failed: lookup.kind === 'failed' };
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

async function fetchFromApi(nodeId: string, fetchFn: FetchFn): Promise<DigdirLookup> {
  const lookups = await Promise.all(NODE_TYPES.map((type) => fetchNode(type, nodeId, fetchFn)));
  return lookups.find((l) => l.kind === 'found')
    ?? lookups.find((l) => l.kind === 'failed')
    ?? { kind: 'missing' };
}

async function fetchNode(type: string, nodeId: string, fetchFn: FetchFn): Promise<DigdirLookup> {
  const params = new URLSearchParams({
    'filter[drupal_internal__nid]': nodeId,
    [`fields[node--${type}]`]: FIELDS,
  });
  try {
    const response = await fetchFn(`${API_BASE}/${type}?${params}`, {
      headers: { Accept: 'application/vnd.api+json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`[digdir-events] ${type} ${nodeId} answered ${response.status}`);
      return { kind: 'failed' };
    }
    const details = toDetails(await response.json());
    return details ? { kind: 'found', details } : { kind: 'missing' };
  } catch (error) {
    console.error(`[digdir-events] could not fetch ${type} ${nodeId}`, error);
    return { kind: 'failed' };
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
