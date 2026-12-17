/**
 * The open dataset ki-tiltak: the public AI initiatives on /ki-tiltak, one row
 * per initiative, served as /data/ki-tiltak.parquet and .jsonl. Built from
 * kiTiltak, so the rows are the initiatives and agency names the page shows.
 * See docs/open-data.md.
 */
import type { Column, Dataset } from './open-data';
import { kiTiltak, somTekst, visValg, type KiTiltak } from './ki-tiltak';
import { CANONICAL_SITE_URL } from './prod-hosts';

const columns: Column[] = [
  { name: 'id', type: 'string', description: 'Fast ID for tiltaket i registeret (GUID).' },
  {
    name: 'url',
    type: 'string',
    description: 'Adressen til tiltaket på ki.norge.no.',
    example: 'https://ki.norge.no/ki-tiltak?tiltak=3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  },
  { name: 'navn', type: 'string', description: 'Navnet på tiltaket.' },
  {
    name: 'virksomhet',
    type: 'string[]',
    description: 'Virksomhetene som står bak tiltaket, med hovedvirksomheten først.',
    example: '["Entur AS", "Ruter AS"]',
  },
  {
    name: 'orgnr',
    type: 'string[]',
    description: 'Organisasjonsnummer for virksomhetene, i samme rekkefølge som virksomhet.',
  },
  { name: 'fagomrade', type: 'string[]', description: 'Temaene tiltaket hører til. Tom liste når de mangler.' },
  { name: 'beskrivelse', type: 'string', description: 'Beskrivelse av tiltaket. Tom når den mangler.' },
  {
    name: 'fase',
    type: 'string',
    description: 'Fasen tiltaket er i. Tom for eldre tiltak som ikke er meldt inn gjennom skjemaet.',
    example: 'I drift',
  },
  {
    name: 'avslutning',
    type: 'string',
    description: 'Hvordan tiltaket ble avsluttet. Bare for tiltak i fasen Avsluttet.',
  },
  { name: 'kiType', type: 'string[]', description: 'Typen KI tiltaket bruker. Tom liste når den mangler.' },
  { name: 'leveranse', type: 'string[]', description: 'Det tiltaket skal levere. Tom liste når det mangler.' },
  { name: 'opprettet', type: 'date', description: 'Datoen tiltaket ble registrert, i norsk tid.' },
  {
    name: 'tekst',
    type: 'string',
    description: 'Tiltaket som én tekst som kan leses alene: navn, virksomheter, tema, fase, type KI og beskrivelse.',
  },
];

/**
 * The ki-tiltak dataset. kontaktinfo is left out on purpose: it is an email
 * address, not open data. utfall is left out because the site never shows it.
 */
export const aiInitiativesDataset: Dataset = {
  id: 'ki-tiltak',
  title: 'Offentlige KI-tiltak',
  description:
    'KI-tiltak i norsk offentlig sektor, slik de vises på ki.norge.no/ki-tiltak: hva tiltaket er, ' +
    'hvilke virksomheter som står bak, tema, fase, type KI og leveranse. Én rad per tiltak.',
  updates: 'Når KI-tiltakene på nettstedet oppdateres',
  columns,
  formats: ['parquet', 'jsonl'],
  getRows: async () => kiTiltak.map(toRow),
};

/** One initiative as a row of the dataset, with the values the page shows. */
export function toRow(initiative: KiTiltak): Record<string, unknown> {
  const kiType = visValg(initiative.kiType, initiative.kiTypeAnnet);
  return {
    id: initiative.id,
    url: `${CANONICAL_SITE_URL}/ki-tiltak?tiltak=${encodeURIComponent(initiative.id)}`,
    navn: initiative.navn,
    virksomhet: initiative.virksomheter,
    orgnr: initiative.orgnr,
    fagomrade: initiative.fagomrade,
    beskrivelse: initiative.beskrivelse || null,
    fase: initiative.fase ?? null,
    avslutning: initiative.avslutning ?? null,
    kiType,
    leveranse: visValg(initiative.leveranse, initiative.leveranseAnnet),
    opprettet: initiative.registered ?? null,
    tekst: standaloneText(initiative, kiType),
  };
}

// For search and language models that read one row at a time, without the
// column names around it.
function standaloneText(initiative: KiTiltak, kiType: string[]): string {
  const facts = [
    labelled('Virksomhet', initiative.virksomheter),
    labelled('Tema', initiative.fagomrade),
    labelled('Fase', initiative.fase ? [initiative.fase] : []),
    labelled('Type KI', kiType),
  ].filter((line) => line !== '');
  return [initiative.navn, facts.join('\n'), initiative.beskrivelse].filter((part) => part !== '').join('\n\n');
}

function labelled(label: string, values: string[]): string {
  return values.length === 0 ? '' : `${label}: ${somTekst(values)}`;
}
