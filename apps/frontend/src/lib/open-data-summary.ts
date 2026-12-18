import type { Dataset } from './open-data';

export interface DatasetSummary {
  rowCount: number;
  lastUpdated?: Date;
}

/**
 * The newest value in the dataset's date and timestamp columns, so the page
 * says when the content last changed rather than when the file was built.
 */
export async function summarizeDataset(dataset: Dataset): Promise<DatasetSummary> {
  const rows = await dataset.getRows();
  const timeColumns = dataset.columns
    .filter((column) => column.type === 'date' || column.type === 'timestamp')
    .map((column) => column.name);
  const times = rows.flatMap((row) => timeColumns.map((name) => toTime(row[name])));
  const newest = Math.max(...times.filter((time) => !Number.isNaN(time)));
  return {
    rowCount: rows.length,
    lastUpdated: Number.isFinite(newest) ? new Date(newest) : undefined,
  };
}

function toTime(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value);
  return Number.NaN;
}

/** null stands for a dataset that could not be read: the page must not be cached as missing it. */
export function pageCacheControl(summaries: (DatasetSummary | null)[]): string | undefined {
  return summaries.includes(null) ? 'private, no-store' : undefined;
}
