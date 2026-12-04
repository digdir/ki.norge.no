/**
 * The values from the form and the term list. A separate module without JSON imports, so
 * scripts/klargjor-ki-tiltak.mjs can read them directly with node.
 */

/** Alphabetical (nb). All 15 are in use in the dataset. */
export const FAGOMRADER = [
  'Arbeid',
  'Demokrati og styresett',
  'Familie og barn',
  'Helse og omsorg',
  'Infrastruktur',
  'Innbygger',
  'Kultur, idrett og fritid',
  'Natur, klima og miljø',
  'Opplæring og utdanning',
  'Plan, bygg og eiendom',
  'Samfunnssikkerhet og beredskap',
  'Skatt og avgift',
  'Sosial og økonomisk trygghet',
  'Trafikk og transport',
  'Virksomhet',
] as const;

/** "Hvilken fase er tiltaket i?" Single choice. */
export const FASER = ['Innsikt og planlegging', 'Gjennomføring', 'I drift', 'Avsluttet'] as const;

/** The fase that asks the follow-up question "Hvordan ble tiltaket avsluttet?". */
export const AVSLUTTET = 'Avsluttet';

/** "Hvordan ble tiltaket avsluttet?" Single choice, only asked when fase is AVSLUTTET. */
export const AVSLUTNINGER = [
  'Vi har ikke avklart om det skal videreføres',
  'Tiltaket skal ikke videreføres',
  'Tiltaket er fullført som planlagt, det skulle kun gi kunnskap eller beslutningsgrunnlag',
] as const;

/** "Hva skal tiltaket levere?" Multiple choice. */
export const LEVERANSER = ['PoC', 'MVP', 'Pilot', 'Løsning i produksjon', 'Annet'] as const;

/** "Hvilken type KI bruker dere i tiltaket?" Multiple choice, optional. */
export const KI_TYPER = [
  'Generativ KI',
  'Prediktiv KI',
  'Agentisk KI',
  'Språkteknologi',
  'Computer Vision',
  'Anbefalingssystemer',
  'Annet',
] as const;

/** The value that triggers the free-text field "Beskriv nærmere". */
export const ANNET = 'Annet';
