// The open datasets on /data: their types, and the files in Parquet, JSON and
// JSON Lines, made on request from the same rows. See docs/open-data.md.
import { parquetWriteBuffer, type SchemaElement } from 'hyparquet-writer';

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

const CONTENT_TYPES: Record<FileFormat, string> = {
  parquet: 'application/vnd.apache.parquet',
  jsonl: 'application/jsonl; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

type Row = Record<string, unknown>;

export function toParquet(rows: Row[], columns: Column[]): Uint8Array<ArrayBuffer> {
  return writeParquet(projectRows(rows, columns), columns);
}

export function toJsonLines(rows: Row[]): string {
  return rows.map((row) => JSON.stringify(row) + '\n').join('');
}

/**
 * Cache-Control is left to src/middleware.ts, which gives every answer the
 * site-wide policy.
 */
export async function fileResponse(dataset: Dataset, format: FileFormat): Promise<Response> {
  let body: BodyInit;
  try {
    const table = projectRows(await dataset.getRows(), dataset.columns);
    body = fileBody(table, dataset.columns, format);
  } catch (error) {
    console.error(`[data] ${dataset.id}.${format} failed`, error);
    return new Response(`${dataset.id}.${format} er ikke tilgjengelig.`, {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' },
    });
  }
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': CONTENT_TYPES[format],
      'Content-Disposition': `attachment; filename="${dataset.id}.${format}"`,
      // So that browser tools on other sites can read the files.
      'Access-Control-Allow-Origin': '*',
    },
  });
}

function fileBody(table: Row[], columns: Column[], format: FileFormat): BodyInit {
  if (format === 'parquet') return writeParquet(table, columns);
  if (format === 'jsonl') return toJsonLines(table);
  return JSON.stringify(table);
}

// Every format holds exactly the declared columns, in the same form: a missing
// value is null, a date is YYYY-MM-DD and a timestamp an ISO string in UTC.
function projectRows(rows: Row[], columns: Column[]): Row[] {
  return rows.map((row) =>
    Object.fromEntries(columns.map((column) => [column.name, columnValue(row[column.name], column)])),
  );
}

function columnValue(value: unknown, { name, type }: Column): unknown {
  if (value === undefined || value === null) return null;
  if (type === 'date') return toDay(value);
  if (type === 'timestamp') return toInstant(value);
  if (!fitsType(value, type)) throw new Error(`Column ${name} expects ${type}, got ${JSON.stringify(value)}`);
  return value;
}

function fitsType(value: unknown, type: ColumnType): boolean {
  if (type === 'int') return Number.isInteger(value);
  if (type === 'string[]') return Array.isArray(value) && value.every((item) => typeof item === 'string');
  return typeof value === 'string';
}

const OSLO_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Oslo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// A time becomes its day in Oslo, the day the site shows, not its day in UTC.
function toDay(value: unknown): string | null {
  const plain = typeof value === 'string' ? value.trim() : undefined;
  if (plain && /^\d{4}-\d{2}-\d{2}$/.test(plain)) return isRealDay(plain) ? plain : null;
  const time = timeOf(value);
  return time === null ? null : OSLO_DAY.format(time);
}

function toInstant(value: unknown): string | null {
  const time = timeOf(value);
  return time === null ? null : new Date(time).toISOString();
}

function timeOf(value: unknown): number | null {
  if (value instanceof Date) return validTime(value.getTime());
  if (typeof value === 'string') return validTime(Date.parse(value));
  return null;
}

function validTime(time: number): number | null {
  return Number.isNaN(time) ? null : time;
}

function isRealDay(day: string): boolean {
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

function writeParquet(table: Row[], columns: Column[]): Uint8Array<ArrayBuffer> {
  const buffer = parquetWriteBuffer({
    schema: parquetSchema(columns),
    columnData: columns.map((column) => ({
      name: column.name,
      data: table.map((row) => parquetValue(row[column.name], column.type)),
    })),
    codec: 'SNAPPY',
  });
  return new Uint8Array(buffer);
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

// The writer takes DATE and TIMESTAMP_MILLIS values as Date objects. A YYYY-MM-DD
// string is read as UTC midnight, which keeps its day.
function parquetValue(value: unknown, type: ColumnType): unknown {
  if (value === null) return null;
  if (type === 'date' || type === 'timestamp') return new Date(value as string);
  return value;
}
