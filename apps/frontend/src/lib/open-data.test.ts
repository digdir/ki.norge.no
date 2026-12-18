import { describe, expect, test, vi } from 'vitest';
import { parquetMetadata, parquetReadObjects } from 'hyparquet';
import { fileResponse, toJsonLines, toParquet, type Column, type Dataset, type FileFormat } from './open-data';

const columns: Column[] = [
  { name: 'id', type: 'string', description: 'Fast id' },
  { name: 'steg_nr', type: 'int', description: 'Steget' },
  { name: 'opprettet', type: 'date', description: 'Dato' },
  { name: 'endret', type: 'timestamp', description: 'Tidspunkt' },
  { name: 'virksomhet', type: 'string[]', description: 'Liste' },
];

const rows = [
  {
    id: 'a',
    steg_nr: 2,
    opprettet: '2026-03-04',
    endret: '2026-12-01T10:11:12.345+01:00',
    virksomhet: ['Digdir', 'Bufdir'],
  },
  { id: 'b', steg_nr: null, opprettet: null, endret: new Date(Date.UTC(2026, 0, 2)), virksomhet: [] },
  { id: 'c' },
];

const projected = [
  {
    id: 'a',
    steg_nr: 2,
    opprettet: '2026-03-04',
    endret: '2026-12-01T09:11:12.345Z',
    virksomhet: ['Digdir', 'Bufdir'],
  },
  { id: 'b', steg_nr: null, opprettet: null, endret: '2026-01-02T00:00:00.000Z', virksomhet: [] },
  { id: 'c', steg_nr: null, opprettet: null, endret: null, virksomhet: null },
];

function datasetWith(getRows: Dataset['getRows']): Dataset {
  return {
    id: 'ki-tiltak',
    title: 'Offentlige KI-tiltak',
    description: 'Test',
    updates: 'Ved deploy',
    columns,
    formats: ['parquet', 'jsonl', 'json'],
    getRows,
  };
}

async function readParquet(bytes: Uint8Array<ArrayBuffer>) {
  return parquetReadObjects({ file: bytes.buffer });
}

async function readFile(response: Response, format: FileFormat): Promise<unknown[]> {
  if (format === 'parquet') return readParquet(new Uint8Array(await response.arrayBuffer()));
  const text = await response.text();
  if (format === 'json') return JSON.parse(text);
  return text.trimEnd().split('\n').map((line) => JSON.parse(line));
}

function quietErrors() {
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

describe('toParquet', () => {
  test('round-trips lists, nulls, dates and UTC millisecond timestamps through hyparquet', async () => {
    const back = await readParquet(toParquet(rows, columns));

    expect(back).toEqual([
      {
        id: 'a',
        steg_nr: 2,
        opprettet: new Date('2026-03-04T00:00:00Z'),
        endret: new Date('2026-12-01T09:11:12.345Z'),
        virksomhet: ['Digdir', 'Bufdir'],
      },
      { id: 'b', steg_nr: null, opprettet: null, endret: new Date('2026-01-02T00:00:00Z'), virksomhet: [] },
      { id: 'c', steg_nr: null, opprettet: null, endret: null, virksomhet: null },
    ]);
  });

  test('writes an empty or unparseable date or timestamp as null', async () => {
    const back = await readParquet(
      toParquet(
        [
          { id: 'a', opprettet: '', endret: '' },
          { id: 'b', opprettet: 'ikke en dato', endret: 'ikke en dato' },
        ],
        columns,
      ),
    );

    expect(back.map((row) => [row.opprettet, row.endret])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  test('takes the day of a date with a time from the calendar in Oslo', async () => {
    const back = await readParquet(toParquet([{ id: 'a', opprettet: '2026-03-04T23:30:00Z' }], columns));

    expect(back[0].opprettet).toEqual(new Date('2026-03-05T00:00:00Z'));
  });

  test('writes a valid file with the columns and no rows', async () => {
    const bytes = toParquet([], columns);

    expect(await readParquet(bytes)).toEqual([]);
    expect(parquetMetadata(bytes.buffer).schema.map((element) => element.name)).toEqual(
      expect.arrayContaining(columns.map((column) => column.name)),
    );
  });

  test('compresses with Snappy', () => {
    const bytes = toParquet(rows, columns);
    const codecs = parquetMetadata(bytes.buffer).row_groups.flatMap((group) =>
      group.columns.map((column) => column.meta_data?.codec),
    );
    expect(new Set(codecs)).toEqual(new Set(['SNAPPY']));
  });
});

describe('toJsonLines', () => {
  test('writes one JSON object per line', () => {
    expect(toJsonLines([{ id: 'a' }, { id: 'b' }])).toBe('{"id":"a"}\n{"id":"b"}\n');
  });
});

describe('fileResponse', () => {
  const contentTypes: Record<FileFormat, string> = {
    parquet: 'application/vnd.apache.parquet',
    jsonl: 'application/jsonl; charset=utf-8',
    json: 'application/json; charset=utf-8',
  };

  for (const format of ['parquet', 'jsonl', 'json'] as const) {
    test(`answers ${format} with its type, file name and open CORS, holding exactly the declared columns`, async () => {
      const response = await fileResponse(datasetWith(async () => rows), format);

      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe(contentTypes[format]);
      expect(response.headers.get('Content-Disposition')).toBe(`attachment; filename="ki-tiltak.${format}"`);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
      const back = await readFile(response, format);
      if (format === 'parquet') expect(back).toHaveLength(3);
      else expect(back).toEqual(projected);
    });
  }

  test('drops fields that are not declared columns and fills the missing ones with null', async () => {
    const response = await fileResponse(datasetWith(async () => [{ id: 'c', intern: 'x' }]), 'json');

    expect(await response.json()).toEqual([
      { id: 'c', steg_nr: null, opprettet: null, endret: null, virksomhet: null },
    ]);
  });

  test('answers 502, never an empty file, when getRows throws', async () => {
    quietErrors();
    const response = await fileResponse(
      datasetWith(async () => {
        throw new Error('CMS nede');
      }),
      'parquet',
    );

    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('ki-tiltak.parquet er ikke tilgjengelig.');
  });

  test('answers 502 when a row cannot be written, such as a string where a list is declared', async () => {
    quietErrors();
    const response = await fileResponse(datasetWith(async () => [{ id: 'a', virksomhet: 'Digdir' }]), 'parquet');

    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
});
