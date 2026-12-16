import { describe, expect, test, vi } from 'vitest';
import { parquetMetadata, parquetReadObjects } from 'hyparquet';
import { fileResponse, toJsonLines, toParquet, type Column, type Dataset } from './open-data';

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

describe('toParquet', () => {
  test('round-trips lists, nulls, dates and UTC millisecond timestamps through hyparquet', async () => {
    const back = await parquetReadObjects({ file: toParquet(rows, columns).buffer });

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
  test('answers a file with its type, cache and file name', async () => {
    const response = await fileResponse(datasetWith(async () => rows), 'jsonl');

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/jsonl; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=3600, s-maxage=86400');
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="ki-tiltak.jsonl"');
    expect((await response.text()).split('\n')).toHaveLength(4);
  });

  test('answers 502, never an empty file, when getRows throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await fileResponse(
      datasetWith(async () => {
        throw new Error('CMS nede');
      }),
      'parquet',
    );

    expect(response.status).toBe(502);
    expect(response.headers.get('Cache-Control')).toBeNull();
    expect(await response.text()).toBe('ki-tiltak.parquet er ikke tilgjengelig.');
  });
});
