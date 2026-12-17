import { describe, expect, test } from 'vitest';
import { parquetReadObjects } from 'hyparquet';
import { AVSLUTNINGER, kiTiltak, tilKiTiltak, type RawTiltak } from './ki-tiltak';
import { fileResponse } from './open-data';
import { aiInitiativesDataset, toRow } from './open-data-ai-initiatives';
import { allDatasets } from './open-data-list';

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LIST_COLUMNS = ['virksomhet', 'orgnr', 'fagomrade', 'kiType', 'leveranse'];

function initiative(raw: Partial<RawTiltak>) {
  return tilKiTiltak({ id: 'x', navn: 'Tiltak X', virksomhet: 'Digdir', orgnr: '991825827', ...raw }, 'register');
}

function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

// Names the initiative and the column, so a failure says where the address is.
function emailsIn(row: Record<string, unknown>): string[] {
  return Object.entries(row)
    .filter(([, value]) => stringsIn(value).some((text) => EMAIL.test(text)))
    .map(([column]) => `${column} on ${String(row.navn)}`);
}

async function readFile(format: 'parquet' | 'jsonl'): Promise<Record<string, unknown>[]> {
  const response = await fileResponse(aiInitiativesDataset, format);
  expect(response.status).toBe(200);
  if (format === 'parquet') return parquetReadObjects({ file: await response.arrayBuffer() });
  return (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
}

describe('aiInitiativesDataset', () => {
  test('is published on /data as ki-tiltak in Parquet and JSON Lines', () => {
    expect(allDatasets).toContain(aiInitiativesDataset);
    expect(aiInitiativesDataset.id).toBe('ki-tiltak');
    expect(aiInitiativesDataset.formats).toEqual(['parquet', 'jsonl']);
  });

  test('has one row per initiative on /ki-tiltak, with the same ids and agency names', async () => {
    const rows = await aiInitiativesDataset.getRows();
    expect(rows).toHaveLength(kiTiltak.length);
    expect(rows.map((row) => row.id)).toEqual(kiTiltak.map((t) => t.id));
    expect(rows.map((row) => row.virksomhet)).toEqual(kiTiltak.map((t) => t.virksomheter));
  });

  test('leaves kontaktinfo and utfall out of the columns and the rows', async () => {
    const names = aiInitiativesDataset.columns.map((column) => column.name);
    expect(names).not.toContain('kontaktinfo');
    expect(names).not.toContain('utfall');
    const row = toRow(initiative({ kontaktinfo: ['post', 'digdir.no'].join('@') }));
    expect(row).not.toHaveProperty('kontaktinfo');
  });

  test('holds no email address in any column of either file', async () => {
    for (const format of ['parquet', 'jsonl'] as const) {
      const found = (await readFile(format)).flatMap(emailsIn);
      expect(found, `email address in ki-tiltak.${format}`).toEqual([]);
    }
  });

  test('keeps orgnr in the same order as virksomhet', () => {
    const row = toRow(initiative({ virksomhet: ['Første', 'Andre'], orgnr: ['111', '222'] }));
    expect(row.virksomhet).toEqual(['Første', 'Andre']);
    expect(row.orgnr).toEqual(['111', '222']);
  });

  test('links each row to its initiative on /ki-tiltak', () => {
    expect(toRow(initiative({ id: 'abc-1' })).url).toBe('https://ki.norge.no/ki-tiltak?tiltak=abc-1');
  });

  test('gives the free text for Annet in kiType and leveranse, as the page does', () => {
    const row = toRow(
      initiative({ kiType: ['Annet'], kiTypeAnnet: 'Regelmotor', leveranse: ['Annet'], leveranseAnnet: 'Dashbord' }),
    );
    expect(row.kiType).toEqual(['Regelmotor']);
    expect(row.leveranse).toEqual(['Dashbord']);
    expect(toRow(initiative({ leveranse: ['Annet'] })).leveranse).toEqual(['Annet']);
  });

  test('keeps avslutning only for an initiative that has ended', () => {
    const ending = AVSLUTNINGER[1];
    expect(toRow(initiative({ fase: 'Avsluttet', avslutning: ending })).avslutning).toBe(ending);
    expect(toRow(initiative({ fase: 'I drift', avslutning: ending })).avslutning).toBeNull();
  });

  test('turns NA, ikke oppgitt and other empty markers into empty values', () => {
    const row = toRow(
      initiative({
        fagomrade: ['NA'],
        beskrivelse: 'ikke oppgitt',
        fase: 'N/A',
        kiType: ['-'],
        leveranse: null,
        opprettet: 'NA',
      }),
    );
    expect(row).toMatchObject({ fagomrade: [], beskrivelse: null, fase: null, kiType: [], leveranse: [], opprettet: null });
  });

  test('writes a tekst that makes sense alone: what it is, name, agencies, topics, phase, AI, delivery and description', () => {
    const row = toRow(
      initiative({
        navn: 'Chatbot for skatt',
        virksomhet: ['Skatteetaten', 'Digdir'],
        orgnr: ['974761076', '991825827'],
        fagomrade: ['Skatt og avgift'],
        fase: 'Avsluttet',
        avslutning: AVSLUTNINGER[1],
        kiType: ['Generativ KI'],
        leveranse: ['Pilot'],
        beskrivelse: 'Svarer på spørsmål om skattemeldingen.',
      }),
    );
    expect(row.tekst).toBe(
      [
        'KI-tiltak i offentlig sektor: Chatbot for skatt',
        '',
        'Virksomhet: Skatteetaten og Digdir',
        'Tema: Skatt og avgift',
        `Fase: Avsluttet (${AVSLUTNINGER[1]})`,
        'Type KI: Generativ KI',
        'Leveranse: Pilot',
        '',
        'Svarer på spørsmål om skattemeldingen.',
      ].join('\n'),
    );
  });

  test('leaves a line out of tekst when its field is empty', () => {
    expect(toRow(initiative({ navn: 'Bare navn', virksomhet: null, orgnr: null })).tekst).toBe(
      'KI-tiltak i offentlig sektor: Bare navn',
    );
  });

  test('turns Windows line breaks in beskrivelse into plain line breaks, in beskrivelse and tekst', () => {
    const row = toRow(initiative({ navn: 'X', virksomhet: null, orgnr: null, beskrivelse: 'Første linje.\r\n- punkt' }));
    expect(row.beskrivelse).toBe('Første linje.\n- punkt');
    expect(row.tekst).toBe('KI-tiltak i offentlig sektor: X\n\nFørste linje.\n- punkt');
  });

  test('answers each route in its own format', async () => {
    const routes = {
      parquet: await import('../pages/data/ki-tiltak.parquet'),
      jsonl: await import('../pages/data/ki-tiltak.jsonl'),
    };
    for (const [format, route] of Object.entries(routes)) {
      const response = await route.GET({} as Parameters<typeof route.GET>[0]);
      expect(response.headers.get('Content-Disposition')).toBe(`attachment; filename="ki-tiltak.${format}"`);
    }
  });

  test('gives every declared column in both files, opprettet as a date', async () => {
    const names = aiInitiativesDataset.columns.map((column) => column.name);
    for (const format of ['parquet', 'jsonl'] as const) {
      const rows = await readFile(format);
      expect(rows).toHaveLength(kiTiltak.length);
      for (const row of rows) expect(Object.keys(row)).toEqual(names);
    }
    const jsonRows = await readFile('jsonl');
    expect(jsonRows.some((row) => row.opprettet !== null)).toBe(true);
    for (const row of jsonRows) {
      if (row.opprettet !== null) expect(row.opprettet).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const name of LIST_COLUMNS) expect(Array.isArray(row[name])).toBe(true);
    }
    const parquetDates = (await readFile('parquet')).map((row) => row.opprettet).filter((value) => value !== null);
    expect(parquetDates.length).toBeGreaterThan(0);
    for (const value of parquetDates) expect(value).toBeInstanceOf(Date);
  });
});
