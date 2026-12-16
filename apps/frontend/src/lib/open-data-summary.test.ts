import { describe, expect, test } from 'vitest';
import type { Dataset } from './open-data';
import { pageCacheControl, summarizeDataset } from './open-data-summary';

function datasetWith(rows: Record<string, unknown>[]): Dataset {
  return {
    id: 'veiledninger',
    title: 'Veiledninger',
    description: 'Test',
    updates: 'Når en veiledning publiseres',
    columns: [
      { name: 'tittel', type: 'string', description: '' },
      { name: 'publisert', type: 'date', description: '' },
      { name: 'endret', type: 'timestamp', description: '' },
    ],
    formats: ['parquet'],
    getRows: async () => rows,
  };
}

describe('summarizeDataset', () => {
  test('counts the rows and takes the newest date or timestamp as last updated', async () => {
    const summary = await summarizeDataset(
      datasetWith([
        { tittel: '2027-01-01', publisert: '2026-05-01', endret: '2026-11-30T08:00:00Z' },
        { tittel: 'b', publisert: new Date('2026-12-02'), endret: null },
      ]),
    );
    expect(summary).toEqual({ rowCount: 2, lastUpdated: new Date('2026-12-02') });
  });

  test('has no last updated when no row has a date', async () => {
    const summary = await summarizeDataset(datasetWith([{ tittel: 'a', publisert: null }]));
    expect(summary).toEqual({ rowCount: 1, lastUpdated: undefined });
  });
});

describe('pageCacheControl', () => {
  test('keeps /data out of the cache when a dataset could not be read', () => {
    expect(pageCacheControl([{ rowCount: 1 }, null])).toBe('private, no-store');
  });

  test('leaves the cache to the site when every dataset was read', () => {
    expect(pageCacheControl([{ rowCount: 1 }])).toBeUndefined();
    expect(pageCacheControl([])).toBeUndefined();
  });
});
