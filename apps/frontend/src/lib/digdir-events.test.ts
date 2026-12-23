import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  clearDigdirEventCache,
  digdirEventUrl,
  digdirNodeId,
  fetchDigdirEvent,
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

function jsonResponse(data: unknown[]): Response {
  return new Response(JSON.stringify({ data }), { status: 200 });
}

const SAMT_BU = {
  attributes: {
    title: 'SAMT-BU markedsdialog',
    field_start_date: '2026-12-10T09:00:00+00:00',
    field_end_date: '2026-12-10T13:00:00+00:00',
    field_location: 'Økern Portal, Digdirs konferansesenter, 3. etasje',
    field_city: 'Oslo',
  },
};

// Answers like digdir.no: the node is found under one of the two types, the other is empty.
function digdirApi(type: 'course' | 'coursefront', node: unknown) {
  return vi.fn(async (url: string | URL | Request) => {
    const isType = String(url).includes(`/node/${type}?`);
    return jsonResponse(isType ? [node] : []);
  });
}

afterEach(() => clearDigdirEventCache());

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
  test('only returns https links on digdir.no', () => {
    expect(digdirEventUrl(` ${LINK} `)).toBe(LINK);
    expect(digdirEventUrl('https://example.com/8557')).toBeNull();
  });
});

describe('Oslo time', () => {
  test('converts UTC to local time without an offset, in winter and in summer', () => {
    expect(toOsloLocalDateTime('2026-12-10T09:00:00+00:00')).toBe('2026-12-10T10:00:00');
    expect(toOsloLocalDateTime('2026-06-16T08:00:00+00:00')).toBe('2026-06-16T10:00:00');
    expect(toOsloLocalDateTime('2027-02-16T23:00:00+00:00')).toBe('2027-02-17T00:00:00');
  });

  test('gives the time range, and nothing for an event without a time of day', () => {
    expect(timeRange('2026-12-10T09:00:00+00:00', '2026-12-10T13:00:00+00:00')).toBe('10:00-14:00');
    expect(timeRange('2026-12-10T09:00:00+00:00')).toBe('10:00');
    expect(timeRange('2027-02-16T23:00:00+00:00', '2027-02-17T23:00:00+00:00')).toBeUndefined();
  });
});

describe('fetchDigdirEvent', () => {
  test('finds the node as either course or coursefront', async () => {
    const fetchFn = digdirApi('coursefront', SAMT_BU);
    const details = await fetchDigdirEvent('8557', fetchFn);
    expect(details?.title).toBe('SAMT-BU markedsdialog');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const urls = fetchFn.mock.calls.map(([url]) => decodeURIComponent(String(url)));
    expect(urls.some((u) => u.includes('/node/course?') && u.includes('filter[drupal_internal__nid]=8557'))).toBe(true);
    expect(urls.some((u) => u.includes('/node/coursefront?') && u.includes('fields[node--coursefront]='))).toBe(true);
  });

  test('caches the answer, so digdir.no is asked once per node', async () => {
    const fetchFn = digdirApi('course', SAMT_BU);
    await fetchDigdirEvent('8557', fetchFn, 0);
    await fetchDigdirEvent('8557', fetchFn, 60_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  test('retries a failed lookup sooner than a successful one', async () => {
    const failing = vi.fn(async () => new Response('', { status: 503 }));
    expect(await fetchDigdirEvent('8557', failing, 0)).toBeNull();
    const working = digdirApi('course', SAMT_BU);
    expect(await fetchDigdirEvent('8557', working, 30_000)).toBeNull();
    expect((await fetchDigdirEvent('8557', working, 61_000))?.title).toBe('SAMT-BU markedsdialog');
  });

  test('gives null when the request throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const throwing = vi.fn(async () => { throw new Error('timeout'); });
    expect(await fetchDigdirEvent('8557', throwing)).toBeNull();
  });
});

describe('withDigdirDetails', () => {
  test('fills in title, dates, time and place from digdir.no', async () => {
    const [result] = await withDigdirDetails([event({ digdirLenke: LINK, tittel: '' })], digdirApi('course', SAMT_BU));
    expect(result).toMatchObject({
      tittel: 'SAMT-BU markedsdialog',
      startDato: '2026-12-10T10:00:00',
      sluttDato: '2026-12-10T14:00:00',
      tid: '10:00-14:00',
      sted: 'Økern Portal, Digdirs konferansesenter, 3. etasje',
    });
  });

  test('keeps a time the editor wrote', async () => {
    const [result] = await withDigdirDetails([event({ digdirLenke: LINK, tid: 'Hele dagen' })], digdirApi('course', SAMT_BU));
    expect(result.tid).toBe('Hele dagen');
  });

  test('an event without a time of day stays on one day', async () => {
    const allDay = { attributes: { title: 'Heldag', field_start_date: '2027-02-16T23:00:00+00:00', field_end_date: '2027-02-17T23:00:00+00:00', field_city: 'Oslo' } };
    const [result] = await withDigdirDetails([event({ digdirLenke: LINK })], digdirApi('course', allDay));
    expect(result.startDato).toBe('2027-02-17T00:00:00');
    expect(result.sluttDato).toBe('2027-02-17T23:59:00');
    expect(result.tid).toBeUndefined();
    expect(result.sted).toBe('Oslo');
  });

  test('falls back to what the editor wrote when digdir.no does not answer', async () => {
    const failing = vi.fn(async () => new Response('', { status: 500 }));
    const withDate = event({ id: 'a', digdirLenke: LINK, startDato: '2026-12-10T00:00:00' });
    const withoutDate = event({ id: 'b', digdirLenke: 'https://www.digdir.no/x/9999' });
    const result = await withDigdirDetails([withDate, withoutDate], failing);
    expect(result.map((e) => e.id)).toEqual(['a']);
    expect(result[0].tittel).toBe('Fra Umbraco');
  });

  test('does not call digdir.no for ordinary events', async () => {
    const fetchFn = vi.fn();
    const ordinary = event({ startDato: '2026-12-10T00:00:00' });
    expect(await withDigdirDetails([ordinary], fetchFn)).toEqual([ordinary]);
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
