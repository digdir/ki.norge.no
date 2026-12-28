import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  clearDigdirEventCache,
  digdirEventUrl,
  digdirNodeId,
  lookupDigdirEvents,
  timeRange,
  toOsloLocalDateTime,
  withDigdirDetails,
} from './digdir-events';
import { hendelseTilEventCard } from './kalender';
import type { Kalenderhendelse } from './umbraco';

const LINK = 'https://www.digdir.no/datadeling/samt-bu-markedsdialog/8557';

function event(overrides: Partial<Kalenderhendelse> = {}): Kalenderhendelse {
  return {
    id: 'e1',
    documentId: 'e1',
    tittel: 'Fra Umbraco',
    slug: 'fra-umbraco',
    startDato: '',
    createdAt: '',
    updatedAt: '',
    publishedAt: '',
    locale: 'nb-NO',
    ...overrides,
  };
}

function node(nid: number, attributes: Record<string, unknown>) {
  return { attributes: { drupal_internal__nid: nid, ...attributes } };
}

const SAMT_BU = node(8557, {
  title: 'SAMT-BU markedsdialog',
  field_start_date: '2026-12-10T09:00:00+00:00',
  field_end_date: '2026-12-10T13:00:00+00:00',
  field_location: 'Økern Portal, Digdirs konferansesenter, 3. etasje',
  field_city: 'Oslo',
});

const KONFERANSE = node(8464, {
  title: 'Digitaliseringskonferansen 2027',
  field_start_date: '2027-05-31T08:00:00+00:00',
  field_end_date: '2027-06-01T13:30:00+00:00',
  field_location: 'Clarion Hotel the Hub',
  field_city: 'Oslo',
});

type Node = ReturnType<typeof node>;

// Answers like digdir.no: each type returns the nodes of that type whose id is in the IN filter.
function digdirApi(nodes: { course?: Node[]; coursefront?: Node[] }) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url));
    const type = u.pathname.split('/').pop() as 'course' | 'coursefront';
    const wanted = new Set(u.searchParams.getAll('filter[nid][condition][value][]'));
    const data = (nodes[type] ?? []).filter((n) => wanted.has(String(n.attributes.drupal_internal__nid)));
    return new Response(JSON.stringify({ data }), { status: 200 });
  });
}

function silenceErrors() {
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

afterEach(() => {
  clearDigdirEventCache();
  vi.restoreAllMocks();
});

describe('digdirNodeId', () => {
  test('takes the node id from the end of the path', () => {
    expect(digdirNodeId(LINK)).toBe('8557');
    expect(digdirNodeId(`${LINK}/`)).toBe('8557');
    expect(digdirNodeId('https://digdir.no/x/42?utm=1')).toBe('42');
  });

  test('rejects links that are not a digdir.no event', () => {
    expect(digdirNodeId(undefined)).toBeNull();
    expect(digdirNodeId('https://www.digdir.no/datadeling/samt-bu-markedsdialog')).toBeNull();
    expect(digdirNodeId('https://evil.example/digdir.no/8557')).toBeNull();
    expect(digdirNodeId('http://www.digdir.no/x/8557')).toBeNull();
    expect(digdirNodeId('ikke en lenke')).toBeNull();
  });
});

describe('digdirEventUrl', () => {
  test('only returns https links to an event on digdir.no', () => {
    expect(digdirEventUrl(` ${LINK} `)).toBe(LINK);
    expect(digdirEventUrl(`${LINK}?utm_source=nyhetsbrev`)).toBe(`${LINK}?utm_source=nyhetsbrev`);
    expect(digdirEventUrl('https://example.com/8557')).toBeNull();
    expect(digdirEventUrl('https://www.digdir.no/datadeling')).toBeNull();
  });
});

describe('Oslo time', () => {
  test('converts UTC to local time without an offset, in winter and in summer', () => {
    expect(toOsloLocalDateTime('2026-12-10T09:00:00+00:00')).toBe('2026-12-10T10:00:00');
    expect(toOsloLocalDateTime('2026-06-16T08:00:00+00:00')).toBe('2026-06-16T10:00:00');
    expect(toOsloLocalDateTime('2027-02-16T23:00:00+00:00')).toBe('2027-02-17T00:00:00');
  });

  test('gives the time range, and nothing for an event from midnight to midnight', () => {
    expect(timeRange('2026-12-10T09:00:00+00:00', '2026-12-10T13:00:00+00:00')).toBe('10:00-14:00');
    expect(timeRange('2026-12-10T09:00:00+00:00')).toBe('10:00');
    expect(timeRange('2027-02-16T23:00:00+00:00', '2027-02-17T23:00:00+00:00')).toBeUndefined();
  });

  test('keeps the time of an event that starts at midnight but ends during the day', () => {
    expect(timeRange('2027-02-16T23:00:00+00:00', '2027-02-17T11:00:00+00:00')).toBe('00:00-12:00');
  });
});

describe('lookupDigdirEvents', () => {
  test('asks each type once for all the events, and finds them under either type', async () => {
    const fetchFn = digdirApi({ course: [SAMT_BU], coursefront: [KONFERANSE] });
    const lookups = await lookupDigdirEvents(['8557', '8464'], fetchFn);
    expect(lookups.get('8557')).toMatchObject({ kind: 'found', details: { title: 'SAMT-BU markedsdialog' } });
    expect(lookups.get('8464')).toMatchObject({ kind: 'found', details: { title: 'Digitaliseringskonferansen 2027' } });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const urls = fetchFn.mock.calls.map(([url]) => decodeURIComponent(String(url)));
    expect(urls.every((u) => u.includes('filter[nid][condition][operator]=IN'))).toBe(true);
    expect(urls.some((u) => u.includes('/node/coursefront?') && u.includes('fields[node--coursefront]='))).toBe(true);
  });

  test('splits more than 50 events into batches', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => String(1000 + i));
    const fetchFn = digdirApi({});
    await lookupDigdirEvents(ids, fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  test('an event neither type has is missing, not a failure', async () => {
    const lookups = await lookupDigdirEvents(['9999'], digdirApi({ course: [SAMT_BU] }));
    expect(lookups.get('9999')).toEqual({ kind: 'missing' });
  });

  test('an event not found while the other type failed counts as failed', async () => {
    silenceErrors();
    const fetchFn = vi.fn(async (url: string | URL | Request) =>
      String(url).includes('/node/coursefront?')
        ? new Response('', { status: 503 })
        : new Response(JSON.stringify({ data: [SAMT_BU] }), { status: 200 }));
    const lookups = await lookupDigdirEvents(['8557', '8464'], fetchFn);
    expect(lookups.get('8557')?.kind).toBe('found');
    expect(lookups.get('8464')).toEqual({ kind: 'failed' });
  });

  test('an error or a timeout means digdir.no failed', async () => {
    silenceErrors();
    const throwing = vi.fn(async () => { throw new Error('timeout'); });
    expect((await lookupDigdirEvents(['8557'], throwing)).get('8557')).toEqual({ kind: 'failed' });
  });

  test('an answer without data means digdir.no failed', async () => {
    silenceErrors();
    const empty = vi.fn(async () => new Response('null', { status: 200 }));
    expect((await lookupDigdirEvents(['8557'], empty)).get('8557')).toEqual({ kind: 'failed' });
  });

  test('asks only for the events not in the cache', async () => {
    const fetchFn = digdirApi({ course: [SAMT_BU], coursefront: [KONFERANSE] });
    await lookupDigdirEvents(['8557'], fetchFn, 0);
    await lookupDigdirEvents(['8557', '8464'], fetchFn, 60_000);
    const secondRound = fetchFn.mock.calls.slice(2).map(([url]) => decodeURIComponent(String(url)));
    expect(secondRound).toHaveLength(2);
    expect(secondRound.every((u) => u.includes('[value][]=8464') && !u.includes('[value][]=8557'))).toBe(true);
  });

  test('does not share a fetch that is still running between callers', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const api = digdirApi({ course: [SAMT_BU] });
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      await gate;
      return api(url);
    });
    const first = lookupDigdirEvents(['8557'], fetchFn, 0);
    const second = lookupDigdirEvents(['8557'], fetchFn, 0);
    release();
    await Promise.all([first, second]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  test('retries a failed lookup sooner than a successful one', async () => {
    silenceErrors();
    const failing = vi.fn(async () => new Response('', { status: 503 }));
    expect((await lookupDigdirEvents(['8557'], failing, 0)).get('8557')?.kind).toBe('failed');
    const working = digdirApi({ course: [SAMT_BU] });
    expect((await lookupDigdirEvents(['8557'], working, 30_000)).get('8557')?.kind).toBe('failed');
    expect((await lookupDigdirEvents(['8557'], working, 61_000)).get('8557')?.kind).toBe('found');
  });
});

describe('withDigdirDetails', () => {
  test('fills in title, dates, time and place from digdir.no', async () => {
    const { events: [result], degraded } = await withDigdirDetails(
      [event({ digdirLenke: LINK, tittel: '' })],
      digdirApi({ course: [SAMT_BU] }),
    );
    expect(degraded).toBe(false);
    expect(result).toMatchObject({
      tittel: 'SAMT-BU markedsdialog',
      startDato: '2026-12-10T10:00:00',
      sluttDato: '2026-12-10T14:00:00',
      tid: '10:00-14:00',
      sted: 'Økern Portal, Digdirs konferansesenter, 3. etasje',
    });
  });

  test('keeps a time the editor wrote', async () => {
    const { events: [result] } = await withDigdirDetails(
      [event({ digdirLenke: LINK, tid: 'Hele dagen' })],
      digdirApi({ course: [SAMT_BU] }),
    );
    expect(result.tid).toBe('Hele dagen');
  });

  test('an event without a time of day stays on one day', async () => {
    const allDay = node(8557, { title: 'Heldag', field_start_date: '2027-02-16T23:00:00+00:00', field_end_date: '2027-02-17T23:00:00+00:00', field_city: 'Oslo' });
    const { events: [result] } = await withDigdirDetails([event({ digdirLenke: LINK })], digdirApi({ course: [allDay] }));
    expect(result.startDato).toBe('2027-02-17T00:00:00');
    expect(result.sluttDato).toBe('2027-02-17T23:59:00');
    expect(result.tid).toBeUndefined();
    expect(result.sted).toBe('Oslo');
  });

  test('an event that ends at midnight ends the same day', async () => {
    const evening = node(8557, { title: 'Kveld', field_start_date: '2026-12-10T17:00:00+00:00', field_end_date: '2026-12-10T23:00:00+00:00' });
    const { events: [result] } = await withDigdirDetails([event({ digdirLenke: LINK })], digdirApi({ course: [evening] }));
    expect(result.startDato).toBe('2026-12-10T18:00:00');
    expect(result.sluttDato).toBe('2026-12-10T23:59:00');
    expect(result.tid).toBe('18:00-00:00');
  });

  test('uses only the dates from digdir.no, and ignores an end date that cannot be read', async () => {
    const moved = node(8557, { title: 'Flyttet', field_start_date: '2027-01-20T09:00:00+00:00', field_end_date: 'ukjent' });
    const { events: [result] } = await withDigdirDetails(
      [event({ digdirLenke: LINK, startDato: '2026-12-10T00:00:00', sluttDato: '2026-12-10T00:00:00' })],
      digdirApi({ course: [moved] }),
    );
    expect(result.startDato).toBe('2027-01-20T10:00:00');
    expect(result.sluttDato).toBeUndefined();
  });

  test('leaves out events without a start date, also with an end date or when digdir.no fails', async () => {
    silenceErrors();
    const failing = vi.fn(async () => new Response('', { status: 503 }));
    const { events, degraded } = await withDigdirDetails(
      [event({ digdirLenke: LINK }), event({ sluttDato: '2027-02-01T00:00:00' })],
      failing,
    );
    expect(events).toEqual([]);
    expect(degraded).toBe(true);
  });

  test('falls back to what the editor wrote when digdir.no fails, and says the result is degraded', async () => {
    silenceErrors();
    const failing = vi.fn(async () => new Response('', { status: 500 }));
    const { events, degraded } = await withDigdirDetails(
      [event({ digdirLenke: LINK, startDato: '2026-12-10T00:00:00' })],
      failing,
    );
    expect(degraded).toBe(true);
    expect(events[0].startDato).toBe('2026-12-10T00:00:00');
    expect(events[0].tittel).toBe('Fra Umbraco');
  });

  test('an event deleted on digdir.no is left out, also with a date from the editor, without marking the result degraded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { events, degraded } = await withDigdirDetails(
      [event({ digdirLenke: LINK, startDato: '2026-12-10T00:00:00' })],
      digdirApi({}),
    );
    expect(degraded).toBe(false);
    expect(events).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('8557'));
  });

  test('does not call digdir.no for ordinary events', async () => {
    const fetchFn = vi.fn();
    const ordinary = event({ startDato: '2026-12-10T00:00:00' });
    expect(await withDigdirDetails([ordinary], fetchFn)).toEqual({ events: [ordinary], degraded: false });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('hendelseTilEventCard', () => {
  test('links an event from digdir.no to digdir.no, and others to their own page', () => {
    const fromDigdir = event({ digdirLenke: LINK, startDato: '2026-12-10T10:00:00' });
    const ordinary = event({ startDato: '2026-12-10T10:00:00' });
    expect(hendelseTilEventCard(fromDigdir).href).toBe(LINK);
    expect(hendelseTilEventCard(ordinary).href).toBe('/kalender/fra-umbraco');
  });
});
