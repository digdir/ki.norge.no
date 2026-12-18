import { describe, expect, test } from 'vitest';
import { allDatasets } from './open-data-list';

describe('allDatasets', () => {
  test('gives every column of every published dataset an example', () => {
    const missing = allDatasets.flatMap((dataset) =>
      dataset.columns.filter((column) => !column.example?.trim()).map((column) => `${dataset.id}.${column.name}`),
    );
    expect(missing).toEqual([]);
  });
});
