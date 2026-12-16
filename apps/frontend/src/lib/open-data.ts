import { parquetWriteBuffer } from 'hyparquet-writer/src/write.js';
import type { SchemaElement } from 'hyparquet-writer';

export type ColumnType = 'string' | 'int' | 'date' | 'timestamp' | 'string[]';

export interface Column {
  name: string;
  type: ColumnType;
  description: string;
  example?: string;
}

export type FileFormat = 'parquet' | 'jsonl' | 'json';

export interface Dataset {
  id: 'veiledninger' | 'ki-tiltak';
  title: string;
  description: string;
  updates: string;
  columns: Column[];
  formats: FileFormat[];
  getRows(): Promise<Record<string, unknown>[]>;
}

// Placeholders until the licence and the shared inbox are chosen.
export const LICENCE: { name: string; url: string } = {
  name: 'Lisens ikke valgt ennå',
  url: '',
};
export const PUBLISHER = 'KI Norge, Digitaliseringsdirektoratet';
export const CONTACT = 'ikke-valgt@ki.norge.no';

// Same as llms.txt. src/middleware.ts replaces it with the site-wide policy, ten
// minutes at the edge, and the CMS purges /data and the files on publish.
const CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400';

const CONTENT_TYPES: Record<FileFormat, string> = {
  parquet: 'application/vnd.apache.parquet',
  jsonl: 'application/jsonl; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

export function toParquet(rows: Record<string, unknown>[], columns: Column[]): Uint8Array<ArrayBuffer> {
  const buffer = parquetWriteBuffer({
    schema: parquetSchema(columns),
    columnData: columns.map((column) => ({
      name: column.name,
      data: rows.map((row) => parquetValue(row[column.name], column.type)),
    })),
    codec: 'SNAPPY',
  });
  return new Uint8Array(buffer);
}

export function toJsonLines(rows: Record<string, unknown>[]): string {
  return rows.map((row) => JSON.stringify(row) + '\n').join('');
}

export async function fileResponse(dataset: Dataset, format: FileFormat): Promise<Response> {
  let rows: Record<string, unknown>[];
  try {
    rows = await dataset.getRows();
  } catch (error) {
    console.error(`[data] ${dataset.id}.${format} failed`, error);
    return new Response(`${dataset.id}.${format} er ikke tilgjengelig.`, {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return new Response(fileBody(dataset, format, rows), {
    status: 200,
    headers: {
      'Content-Type': CONTENT_TYPES[format],
      'Cache-Control': CACHE_CONTROL,
      'Content-Disposition': `attachment; filename="${dataset.id}.${format}"`,
    },
  });
}

function fileBody(dataset: Dataset, format: FileFormat, rows: Record<string, unknown>[]): BodyInit {
  if (format === 'parquet') return toParquet(rows, dataset.columns);
  if (format === 'jsonl') return toJsonLines(rows);
  return JSON.stringify(rows);
}

function parquetSchema(columns: Column[]): SchemaElement[] {
  const root: SchemaElement = { name: 'root', num_children: columns.length };
  return [root, ...columns.flatMap(schemaElements)];
}

function schemaElements({ name, type }: Column): SchemaElement[] {
  if (type === 'int') return [{ name, type: 'INT32', repetition_type: 'OPTIONAL' }];
  if (type === 'date') return [{ name, type: 'INT32', converted_type: 'DATE', repetition_type: 'OPTIONAL' }];
  if (type === 'timestamp') {
    return [{ name, type: 'INT64', converted_type: 'TIMESTAMP_MILLIS', repetition_type: 'OPTIONAL' }];
  }
  if (type === 'string[]') {
    return [
      { name, repetition_type: 'OPTIONAL', converted_type: 'LIST', num_children: 1 },
      { name: 'list', repetition_type: 'REPEATED', num_children: 1 },
      { name: 'element', type: 'BYTE_ARRAY', converted_type: 'UTF8', repetition_type: 'OPTIONAL' },
    ];
  }
  return [{ name, type: 'BYTE_ARRAY', converted_type: 'UTF8', repetition_type: 'OPTIONAL' }];
}

// 'date' and 'timestamp' columns take a Date or an ISO 8601 string. A date drops
// the time of day; a timestamp is UTC with millisecond precision.
function parquetValue(value: unknown, type: ColumnType): unknown {
  if (value === undefined || value === null) return null;
  const isTime = type === 'date' || type === 'timestamp';
  if (isTime && typeof value === 'string') return new Date(value);
  return value;
}
