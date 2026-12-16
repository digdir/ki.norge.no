import { parquetWriteBuffer } from 'hyparquet-writer/src/write.js';
import type { SchemaElement } from 'hyparquet-writer';

export type Kolonnetype = 'string' | 'int' | 'date' | 'string[]';

export interface Kolonne {
  navn: string;
  type: Kolonnetype;
  beskrivelse: string;
  eksempel?: string;
}

export type Filformat = 'parquet' | 'jsonl' | 'json';

export interface Datasett {
  id: 'veiledninger' | 'ki-tiltak';
  tittel: string;
  beskrivelse: string;
  oppdateres: string;
  kolonner: Kolonne[];
  formater: Filformat[];
  hentRader(): Promise<Record<string, unknown>[]>;
}

// Placeholders until the licence and the shared inbox are chosen.
export const LISENS: { navn: string; url: string } = {
  navn: 'Lisens ikke valgt ennå',
  url: '',
};
export const UTGIVER = 'KI Norge, Digitaliseringsdirektoratet';
export const KONTAKT = 'ikke-valgt@ki.norge.no';

const CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400';

const CONTENT_TYPES: Record<Filformat, string> = {
  parquet: 'application/vnd.apache.parquet',
  jsonl: 'application/jsonl; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

export function tilParquet(rader: Record<string, unknown>[], kolonner: Kolonne[]): Uint8Array<ArrayBuffer> {
  const buffer = parquetWriteBuffer({
    schema: parquetSchema(kolonner),
    columnData: kolonner.map((kolonne) => ({
      name: kolonne.navn,
      data: rader.map((rad) => parquetValue(rad[kolonne.navn], kolonne.type)),
    })),
    codec: 'SNAPPY',
  });
  return new Uint8Array(buffer);
}

export function tilJsonLines(rader: Record<string, unknown>[]): string {
  return rader.map((rad) => JSON.stringify(rad) + '\n').join('');
}

export async function filsvar(datasett: Datasett, format: Filformat): Promise<Response> {
  let rader: Record<string, unknown>[];
  try {
    rader = await datasett.hentRader();
  } catch (error) {
    console.error(`[data] ${datasett.id}.${format} failed`, error);
    return new Response(`${datasett.id}.${format} er ikke tilgjengelig.`, {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  return new Response(fileBody(datasett, format, rader), {
    status: 200,
    headers: {
      'Content-Type': CONTENT_TYPES[format],
      'Cache-Control': CACHE_CONTROL,
      'Content-Disposition': `attachment; filename="${datasett.id}.${format}"`,
    },
  });
}

function fileBody(datasett: Datasett, format: Filformat, rader: Record<string, unknown>[]): BodyInit {
  if (format === 'parquet') return tilParquet(rader, datasett.kolonner);
  if (format === 'jsonl') return tilJsonLines(rader);
  return JSON.stringify(rader);
}

function parquetSchema(kolonner: Kolonne[]): SchemaElement[] {
  const root: SchemaElement = { name: 'root', num_children: kolonner.length };
  return [root, ...kolonner.flatMap(schemaElements)];
}

function schemaElements(kolonne: Kolonne): SchemaElement[] {
  const { navn, type } = kolonne;
  if (type === 'int') return [{ name: navn, type: 'INT32', repetition_type: 'OPTIONAL' }];
  if (type === 'date') {
    return [{ name: navn, type: 'INT32', converted_type: 'DATE', repetition_type: 'OPTIONAL' }];
  }
  if (type === 'string[]') {
    return [
      { name: navn, repetition_type: 'OPTIONAL', converted_type: 'LIST', num_children: 1 },
      { name: 'list', repetition_type: 'REPEATED', num_children: 1 },
      { name: 'element', type: 'BYTE_ARRAY', converted_type: 'UTF8', repetition_type: 'OPTIONAL' },
    ];
  }
  return [{ name: navn, type: 'BYTE_ARRAY', converted_type: 'UTF8', repetition_type: 'OPTIONAL' }];
}

// A 'date' column accepts a Date or an ISO 8601 string; the time of day is dropped.
function parquetValue(value: unknown, type: Kolonnetype): unknown {
  if (value === undefined || value === null) return null;
  if (type === 'date' && typeof value === 'string') return new Date(value);
  return value;
}
