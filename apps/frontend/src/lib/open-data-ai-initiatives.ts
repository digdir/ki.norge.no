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
  {
    name: 'id',
    type: 'string',
    description: 'Fast ID for tiltaket i registeret (GUID).',
    example: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  },
  {
    name: 'url',
    type: 'string',
    description: 'Adressen til tiltaket på ki.norge.no.',
    example: 'https://ki.norge.no/ki-tiltak?tiltak=3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  },
  { name: 'navn', type: 'string', description: 'Navnet på tiltaket.', example: 'Chatbot for byggesøknader' },
  {
    name: 'virksomhet',
    type: 'string[]',
    description: 'Virksomhetene som står bak tiltaket, med hovedvirksomheten først.',
    example: '["Oslo universitetssykehus HF", "Sykehuset Østfold HF"]',
  },
  {
    name: 'orgnr',
    type: 'string[]',
    description:
      'Organisasjonsnummer for virksomhetene, i samme rekkefølge som virksomhet. Tom tekst når nummeret mangler.',
    example: '["993467049", "983971768"]',
  },
  {
    name: 'fagomrade',
    type: 'string[]',
    description: 'Temaene tiltaket hører til. Tom liste når de mangler.',
    example: '["Plan, bygg og eiendom"]',
  },
  {
    name: 'beskrivelse',
    type: 'string',
    description: 'Beskrivelse av tiltaket. Kan inneholde markdown: lenker og punktlister. Tom når den mangler.',
    example: 'Svarer på spørsmål om byggesøknader døgnet rundt.',
  },
  {
    name: 'fase',
    type: 'string',
    description: 'Fasen tiltaket er i. Tom når fasen ikke er oppgitt.',
    example: 'I drift',
  },
  {
    name: 'avslutning',
    type: 'string',
    description: 'Hvordan tiltaket ble avsluttet. Bare for tiltak i fasen Avsluttet.',
    example: 'Tiltaket skal ikke videreføres',
  },
  {
    name: 'kiType',
    type: 'string[]',
    description: 'Typen KI tiltaket bruker. Tom liste når den mangler.',
    example: '["Generativ KI"]',
  },
  {
    name: 'leveranse',
    type: 'string[]',
    description: 'Det tiltaket skal levere. Tom liste når det mangler.',
    example: '["Pilot"]',
  },
  {
    name: 'opprettet',
    type: 'date',
    description: 'Datoen tiltaket ble registrert, i norsk tid.',
    example: '2026-10-02',
  },
  {
    name: 'tekst',
    type: 'string',
    description:
      'Tiltaket som én tekst som kan leses alene: navn, virksomheter, tema, fase, type KI, leveranse og beskrivelse.',
    example: 'KI-tiltak i offentlig sektor: Chatbot for byggesøknader …',
  },
];

/**
 * The ki-tiltak dataset. kontaktinfo is left out by choice: the dataset carries
 * no contact addresses, though the page shows one. utfall is left out because
 * the site never shows it.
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
  const leveranse = visValg(initiative.leveranse, initiative.leveranseAnnet);
  const beskrivelse = initiative.beskrivelse.replace(/\r\n?/g, '\n');
  return {
    id: initiative.id,
    url: `${CANONICAL_SITE_URL}/ki-tiltak?tiltak=${encodeURIComponent(initiative.id)}`,
    navn: initiative.navn,
    virksomhet: initiative.virksomheter,
    orgnr: initiative.orgnr,
    fagomrade: initiative.fagomrade,
    beskrivelse: beskrivelse || null,
    fase: initiative.fase ?? null,
    avslutning: initiative.avslutning ?? null,
    kiType,
    leveranse,
    opprettet: initiative.registered ?? null,
    tekst: standaloneText(initiative, { kiType, leveranse, beskrivelse }),
  };
}

interface ShownValues {
  kiType: string[];
  leveranse: string[];
  beskrivelse: string;
}

// For search and language models that read one row at a time, without the
// column names or the page around it.
function standaloneText(initiative: KiTiltak, shown: ShownValues): string {
  const facts = [
    labelled('Virksomhet', initiative.virksomheter),
    labelled('Tema', initiative.fagomrade),
    labelled('Fase', initiative.fase ? [phaseText(initiative)] : []),
    labelled('Type KI', shown.kiType),
    labelled('Leveranse', shown.leveranse),
  ].filter((line) => line !== '');
  const heading = `KI-tiltak i offentlig sektor: ${initiative.navn}`;
  return [heading, facts.join('\n'), shown.beskrivelse].filter((part) => part !== '').join('\n\n');
}

function phaseText({ fase, avslutning }: KiTiltak): string {
  return avslutning ? `${fase} (${avslutning})` : `${fase}`;
}

function labelled(label: string, values: string[]): string {
  return values.length === 0 ? '' : `${label}: ${somTekst(values)}`;
}
