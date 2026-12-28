import { describe, expect, test } from 'vitest';
import { parseMerkelapp, isFlerDager, formatHendelseDato, formatEventDateBox, hendelseTilEventCard, tidligereTomTekst } from './kalender';

describe('parseMerkelapp', () => {
  test('splits comma-separated values and trims', () => {
    expect(parseMerkelapp('Frokostseminar, Offentlig , Politiet')).toEqual(['Frokostseminar', 'Offentlig', 'Politiet']);
  });
  test('empty/undefined gives an empty list', () => {
    expect(parseMerkelapp(undefined)).toEqual([]);
    expect(parseMerkelapp('')).toEqual([]);
    expect(parseMerkelapp('  ,  ')).toEqual([]);
  });
});

describe('formatHendelseDato', () => {
  // Shown with ordinary spaces, so the expectations read like the text on the page.
  const visible = (parts: string[]) => parts.join(' ').replaceAll('\u00a0', ' ');

  test('single day', () => {
    expect(visible(formatHendelseDato('2026-10-07T00:00:00'))).toBe('7. oktober 2026');
  });
  test('days in the same month share month and year, with an unspaced en dash', () => {
    expect(visible(formatHendelseDato('2026-06-16T00:00:00', '2026-06-17T00:00:00'))).toBe('16.–17. juni 2026');
  });
  test('across a month shows both months, with a spaced en dash', () => {
    expect(visible(formatHendelseDato('2027-05-31T00:00:00', '2027-06-01T00:00:00'))).toBe('31. mai – 1. juni 2027');
  });
  test('across a year shows both full dates', () => {
    expect(visible(formatHendelseDato('2026-12-31T00:00:00', '2027-01-10T00:00:00')))
      .toBe('31. desember 2026 – 10. januar 2027');
  });
  test('a period over a boundary is split after the dash, which never starts a line', () => {
    expect(formatHendelseDato('2026-12-31T00:00:00', '2027-01-10T00:00:00'))
      .toEqual(['31. desember 2026\u00a0–', '10. januar 2027']);
    expect(formatHendelseDato('2027-05-31T00:00:00', '2027-06-01T00:00:00'))
      .toEqual(['31. mai\u00a0–', '1. juni 2027']);
    expect(formatHendelseDato('2026-06-16T00:00:00', '2026-06-17T00:00:00')).toHaveLength(1);
  });
  test('equal start and end counts as single day', () => {
    expect(visible(formatHendelseDato('2026-06-16T00:00:00', '2026-06-16T00:00:00'))).toBe('16. juni 2026');
  });
  test('empty start date gives no parts', () => {
    expect(formatHendelseDato('')).toEqual([]);
  });
});

describe('isFlerDager', () => {
  test('without an end date is false', () => {
    expect(isFlerDager('2026-06-16T00:00:00')).toBe(false);
  });
  test('end date on another day is true', () => {
    expect(isFlerDager('2026-06-16T00:00:00', '2026-06-18T00:00:00')).toBe(true);
  });
});

describe('formatEventDateBox', () => {
  test('single day has the year on its own', () => {
    expect(formatEventDateBox('2026-10-07T00:00:00')).toEqual({ days: ['7. oktober'], year: '2026' });
  });
  test('days in the same month are one part', () => {
    expect(formatEventDateBox('2026-06-16T00:00:00', '2026-06-17T00:00:00'))
      .toEqual({ days: ['16.–17. juni'], year: '2026' });
  });
  test('across a month is split after the dash', () => {
    expect(formatEventDateBox('2027-05-31T00:00:00', '2027-06-01T00:00:00'))
      .toEqual({ days: ['31. mai\u00a0–', '1. juni'], year: '2027' });
  });
  test('across a year shows both years together', () => {
    expect(formatEventDateBox('2026-12-31T00:00:00', '2027-01-10T00:00:00'))
      .toEqual({ days: ['31. desember\u00a0–', '10. januar'], year: '2026–2027' });
  });
  test('the same month in two years still shows both dates', () => {
    expect(formatEventDateBox('2026-06-16T00:00:00', '2027-06-16T00:00:00'))
      .toEqual({ days: ['16. juni\u00a0–', '16. juni'], year: '2026–2027' });
  });
  test('empty start date gives an empty box', () => {
    expect(formatEventDateBox('')).toEqual({ days: [], year: '' });
  });
});

describe('hendelseTilEventCard', () => {
  const base = {
    id: '1', documentId: '1', tittel: 'Bærekraftseminar', slug: 'baerekraftseminar',
    type: 'Frokostseminar, Offentlig', ingress: 'Om grøn teknologi.',
    startDato: '2026-06-16T00:00:00', sluttDato: '2026-06-17T00:00:00',
    tid: '09:00-16:00', sted: 'Digitalt',
    createdAt: '', updatedAt: '', publishedAt: '', locale: 'nb-NO',
  } as never;

  test('kort variant: title, ingress, merkelapp as tags, range date, href', () => {
    expect(hendelseTilEventCard(base)).toEqual({
      href: '/kalender/baerekraftseminar',
      title: 'Bærekraftseminar',
      description: 'Om grøn teknologi.',
      tags: ['Frokostseminar', 'Offentlig'],
      date: ['16.–17. juni 2026'],
      dateBox: { days: ['16.–17. juni'], year: '2026' },
      time: '09:00-16:00',
      location: 'Digitalt',
    });
  });

  test('featured variant: title and ingress empty (shown outside the card)', () => {
    const d = hendelseTilEventCard(base, { variant: 'featured' });
    expect(d.title).toBe('');
    expect(d.description).toBe('');
    expect(d.tags).toEqual(['Frokostseminar', 'Offentlig']);
  });

  test('passes on the nynorsk switch', () => {
    expect(hendelseTilEventCard({ ...(base as object), erNynorsk: true } as never).erNynorsk).toBe(true);
  });

  test('clickable:false drops href (past event)', () => {
    expect(hendelseTilEventCard(base, { clickable: false }).href).toBeUndefined();
  });
});

describe('tidligereTomTekst', () => {
  const naa = new Date('2026-09-03T12:00:00Z');
  const OPPOVER = 'Det tidligere arrangementet er vist øverst på siden.';
  const INGEN = 'Ingen tidligere arrangement.';

  test('featured event has taken place: the tab is empty because it is shown at the top', () => {
    expect(tidligereTomTekst({ startDato: '2026-06-16T09:00:00Z' }, naa)).toBe(OPPOVER);
  });

  test('nothing featured: the tab is empty because the archive is empty', () => {
    expect(tidligereTomTekst(null, naa)).toBe(INGEN);
    expect(tidligereTomTekst(undefined, naa)).toBe(INGEN);
  });

  test('featured event is upcoming: the archive is empty, not lifted', () => {
    expect(tidligereTomTekst({ startDato: '2026-09-07T09:00:00Z' }, naa)).toBe(INGEN);
  });

  test('a multi-day event counts as held only once the end date has passed', () => {
    const overGaar = { startDato: '2026-09-01T09:00:00Z', sluttDato: '2026-09-02T16:00:00Z' };
    const paagaar = { startDato: '2026-09-02T09:00:00Z', sluttDato: '2026-09-04T16:00:00Z' };
    expect(tidligereTomTekst(overGaar, naa)).toBe(OPPOVER);
    expect(tidligereTomTekst(paagaar, naa)).toBe(INGEN);
  });
});
