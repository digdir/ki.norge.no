import { localDateTime } from './event-time';
import type { Kalenderhendelse } from './umbraco';

// Calendar events that the editor points to an event on digdir.no. Title, dates and place are
// fetched from digdir.no's JSON:API, and the card links to the event there. digdir.no has two
// node types for events ("Kurs" and "Store kurs"), and the URL does not say which, so both are
// asked, each for all the events at once.

const API_BASE = 'https://www.digdir.no/api/content/node';
const NODE_TYPES = ['course', 'coursefront'] as const;
const FIELDS = 'drupal_internal__nid,title,field_start_date,field_end_date,field_location,field_city';
// Drupal's JSON:API returns at most 50 items per page.
const BATCH_SIZE = 50;
const DIGDIR_HOSTS = new Set(['www.digdir.no', 'digdir.no']);
const TIMEOUT_MS = 4000;
// Only settled results are kept, as plain data. A Worker request must not await a fetch that
// another request started: if that request ends first, the waiting one never resumes.
// A failure is kept briefly, so an outage on digdir.no costs each isolate one wait a minute.
const FOUND_TTL_MS = 10 * 60 * 1000;
const FAILED_TTL_MS = 60 * 1000;

/**
 * For a page rendered while digdir.no failed. no-store would send every request to the origin for
 * as long as the outage lasts, so the page is cached as long as the failure is.
 */
export const DEGRADED_CACHE_CONTROL = `public, s-maxage=${FAILED_TTL_MS / 1000}`;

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

/**
 * The link, if it is the address of an event on digdir.no, or null, so that nothing else is
 * linked or redirected to. Same rule as DigdirEvent.IsEventUrl in the CMS.
 */
export function digdirEventUrl(link: string | undefined): string | null {
  return digdirNodeId(link) ? parseDigdirUrl(link)!.toString() : null;
}

/**
 * The digdir.no address of a content node that is a digdir event, or null. A digdir event is a
 * kalenderhendelse whose digdirLenke is the address of an event on digdir.no. It is shown as a card
 * that links there, and has no page here. This is the one rule in the frontend, the same as
 * DigdirEvent.Is in the CMS.
 */
export function digdirEventLink(item: { contentType: string; properties?: Record<string, unknown> }): string | null {
  if (item.contentType !== 'kalenderhendelse') return null;
  const link = item.properties?.digdirLenke;
  return typeof link === 'string' ? digdirEventUrl(link) : null;
}

/**
 * Fills in the events that link to digdir.no with the details from there. digdir.no wins for
 * title, dates and place. What the editor wrote is kept as a fallback for when digdir.no does
 * not answer. Events that still have no start date are left out, since they cannot be placed,
 * and so are events digdir.no no longer has, since the card would link to a missing page.
 * `degraded` says that digdir.no failed for at least one event, so the page should be cached briefly.
 */
export async function withDigdirDetails(
  events: Kalenderhendelse[],
  fetchFn: FetchFn = fetch,
): Promise<{ events: Kalenderhendelse[]; degraded: boolean }> {
  const nodeIds = events.map((event) => digdirNodeId(event.digdirLenke));
  const lookups = await lookupDigdirEvents(nodeIds.filter((id): id is string => id !== null), fetchFn);
  const enriched = events.flatMap((event, i) => {
    const lookup = nodeIds[i] ? lookups.get(nodeIds[i]!) : undefined;
    if (lookup?.kind === 'found') return [mergeDetails(event, lookup.details)];
    if (lookup?.kind === 'missing') {
      console.warn(`[digdir-events] digdir.no has no event ${nodeIds[i]}, so "${event.tittel}" is left out`);
      return [];
    }
    return [event];
  });
  return {
    events: enriched.filter(hasValidStartDate),
    degraded: [...lookups.values()].some((lookup) => lookup.kind === 'failed'),
  };
}

/** Looks up the events not in the cache, with one request per node type for each batch. */
export async function lookupDigdirEvents(
  nodeIds: string[],
  fetchFn: FetchFn = fetch,
  now = Date.now(),
): Promise<Map<string, DigdirLookup>> {
  const result = new Map<string, DigdirLookup>();
  const toFetch: string[] = [];
  for (const id of new Set(nodeIds)) {
    const cached = cache.get(id);
    if (cached && cached.expiresAt > now) result.set(id, cached.lookup);
    else toFetch.push(id);
  }

  const batches = chunk(toFetch, BATCH_SIZE);
  const fetched = await Promise.all(batches.map((batch) => fetchBatch(batch, fetchFn)));
  for (const [id, lookup] of fetched.flatMap((batch) => [...batch])) {
    const ttl = lookup.kind === 'failed' ? FAILED_TTL_MS : FOUND_TTL_MS;
    cache.set(id, { expiresAt: now + ttl, lookup });
    result.set(id, lookup);
  }
  return result;
}

export function clearDigdirEventCache(): void {
  cache.clear();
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

// An event that ends at midnight, such as one without a time of day, ends at the start of the
// next day. Step back a minute, or it would show as lasting into that day.
function lastMoment(details: DigdirEventDetails): string | undefined {
  if (!details.end) return undefined;
  const endsAtMidnight = osloTime(details.end) === '00:00' && Date.parse(details.end) > Date.parse(details.start);
  const end = endsAtMidnight ? new Date(Date.parse(details.end) - 60_000).toISOString() : details.end;
  return toOsloLocalDateTime(end);
}

// Asks both node types for the whole batch. A node found under either type is found. Otherwise
// it failed if either request failed, since the failed one might have had it.
async function fetchBatch(nodeIds: string[], fetchFn: FetchFn): Promise<Map<string, DigdirLookup>> {
  const answers = await Promise.all(NODE_TYPES.map((type) => fetchType(type, nodeIds, fetchFn)));
  const anyFailed = answers.some((answer) => answer === null);
  return new Map(nodeIds.map((id): [string, DigdirLookup] => {
    const details = answers.map((answer) => answer?.get(id)).find(Boolean);
    if (details) return [id, { kind: 'found', details }];
    return [id, anyFailed ? { kind: 'failed' } : { kind: 'missing' }];
  }));
}

// The events of one type, by node id, or null if digdir.no did not answer properly.
async function fetchType(
  type: string,
  nodeIds: string[],
  fetchFn: FetchFn,
): Promise<Map<string, DigdirEventDetails> | null> {
  try {
    const response = await fetchFn(batchUrl(type, nodeIds), {
      headers: { Accept: 'application/vnd.api+json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`[digdir-events] ${type} answered ${response.status}`);
      return null;
    }
    return detailsByNodeId(await response.json());
  } catch (error) {
    console.error(`[digdir-events] could not fetch ${type}`, error);
    return null;
  }
}

function batchUrl(type: string, nodeIds: string[]): string {
  const params = new URLSearchParams({
    'filter[nid][condition][path]': 'drupal_internal__nid',
    'filter[nid][condition][operator]': 'IN',
    [`fields[node--${type}]`]: FIELDS,
    'page[limit]': String(BATCH_SIZE),
  });
  for (const id of nodeIds) params.append('filter[nid][condition][value][]', id);
  return `${API_BASE}/${type}?${params}`;
}

function detailsByNodeId(body: unknown): Map<string, DigdirEventDetails> {
  const items = (body as { data?: Array<{ attributes?: Record<string, unknown> }> })?.data ?? [];
  const result = new Map<string, DigdirEventDetails>();
  for (const { attributes } of items) {
    const details = toDetails(attributes);
    if (details && attributes?.drupal_internal__nid != null) result.set(String(attributes.drupal_internal__nid), details);
  }
  return result;
}

function toDetails(attributes: Record<string, unknown> | undefined): DigdirEventDetails | null {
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

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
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
export function toOsloLocalDateTime(iso: string): string {
  return `${localDateTime(new Date(iso))}:00`;
}

function osloTime(iso: string): string {
  return localDateTime(new Date(iso)).slice(11, 16);
}

// digdir.no stores an event without a time of day from midnight to midnight.
function isAllDay(startIso: string, endIso?: string): boolean {
  return osloTime(startIso) === '00:00' && (!endIso || osloTime(endIso) === '00:00');
}

export function timeRange(startIso: string, endIso?: string): string | undefined {
  if (isAllDay(startIso, endIso)) return undefined;
  const startTime = osloTime(startIso);
  return endIso ? `${startTime}-${osloTime(endIso)}` : startTime;
}
