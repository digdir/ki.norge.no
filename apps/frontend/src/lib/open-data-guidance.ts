import type { Column, Dataset } from './open-data';
import {
  buildUrlForContent,
  enrichRteInternalLinks,
  fetchContentAncestorsById,
  getEnkleVeiledninger,
  getStegartiklerForSteg,
  getVeiledningGuider,
  getVeiledningSteg,
  type Artikkel,
  type UmbracoBlock,
  type VeiledningGuide,
  type VeiledningSteg,
} from './umbraco';
import { htmlToMarkdown } from './html-to-markdown';
import { CANONICAL_SITE_URL } from './prod-hosts';
import { renderBlocksHtml, type BlockKind } from './open-data-veiledninger-html';

const columns: Column[] = [
  { name: 'id', type: 'string', description: 'Sidens ID i publiseringsløsningen (GUID).', example: 'a17cc0aa-8cec-4503-a453-92ec84733086' },
  { name: 'url', type: 'string', description: 'Adressen til siden på ki.norge.no.', example: 'https://ki.norge.no/veiledning/kom-i-gang-med-ki/beskriv-behovet' },
  { name: 'type', type: 'string', description: 'steg (et steg i en veiledning), stegartikkel (en artikkel under et steg) eller enkel (en veiledning på én side).', example: 'steg' },
  { name: 'veiledning', type: 'string', description: 'Tittelen på veiledningen siden hører til. Tom for enkle veiledninger.', example: 'Kom i gang med KI' },
  { name: 'del_nr', type: 'int', description: 'Nummeret på delen av veiledningen steget hører til. Tom for enkle veiledninger.', example: '1' },
  { name: 'del', type: 'string', description: 'Tittelen på delen av veiledningen. Tom for enkle veiledninger.', example: 'Kartlegge behovene, dataene og rammevilkårene' },
  { name: 'steg_nr', type: 'int', description: 'Nummeret på steget innenfor delen. Tom for enkle veiledninger.', example: '2' },
  { name: 'forrige', type: 'string', description: 'Adressen til forrige steg i veiledningen. Tom for det første steget og for sider som ikke er steg.' },
  { name: 'neste', type: 'string', description: 'Adressen til neste steg i veiledningen. Tom for det siste steget og for sider som ikke er steg.' },
  { name: 'tittel', type: 'string', description: 'Sidens tittel.', example: 'Beskriv behovet' },
  { name: 'ingress', type: 'string', description: 'Sidens ingress.' },
  { name: 'tekst', type: 'string', description: 'Hele teksten på siden som markdown, uten tittel og ingress. Tom når siden ikke har tekst.' },
  { name: 'sprak', type: 'string', description: 'nb for bokmål, nn for nynorsk.', example: 'nb' },
  { name: 'publisert', type: 'timestamp', description: 'Når siden ble publisert (UTC).' },
  { name: 'endret', type: 'timestamp', description: 'Når siden sist ble endret (UTC).' },
];

export const veiledningerDataset: Dataset = {
  id: 'veiledninger',
  title: 'Veiledninger',
  description:
    'Alle veiledningssidene på ki.norge.no, én rad per side: stegene i de store veiledningene, artiklene under stegene og de enkle veiledningene. Hver rad har hele teksten som markdown, plassen i veiledningen og lenker til forrige og neste steg.',
  updates: 'Når en veiledning publiseres',
  columns,
  formats: ['parquet', 'jsonl'],
  getRows: getVeiledningRows,
};

type Row = Record<string, unknown>;

interface StepRow extends Row {
  id: string;
  veiledning: string;
  del_nr: number;
  del: string;
  steg_nr: number;
}

// Each guide's steps in order, each step followed by its stegartikler, then the
// enkle veiledninger. Any failed collection fetch throws, and the file answers 502.
export async function getVeiledningRows(): Promise<Row[]> {
  const [guides, enkle, stegartikler] = await Promise.all([
    getVeiledningGuider().then((result) => byTitle(result.data)),
    getEnkleVeiledninger().then((result) => byTitle(result.data)),
    getStegartiklerForSteg(''),
  ]);
  await resolveInternalLinks([...enkle, ...stegartikler]);
  const stepRowsPerGuide = await Promise.all(guides.map(guideStepRows));
  const articleRowsByStep = await stegartikkelRowsByStep(stegartikler, stepRowsPerGuide.flat());
  const enkelRows = await Promise.all(enkle.map(enkelRow));

  const guideRows = stepRowsPerGuide.flat().flatMap((step) => [step, ...(articleRowsByStep.get(step.id) ?? [])]);
  return [...guideRows, ...enkelRows];
}

// The collection getters leave internal links as placeholders; the page getters
// (getEnkelVeiledning, getStegartikkel) resolve them, so this does too.
// One call over all the pages, so a target linked from several costs one lookup.
async function resolveInternalLinks(pages: Artikkel[]): Promise<void> {
  await enrichRteInternalLinks(pages.map((page) => page.innhold));
}

async function guideStepRows(guide: VeiledningGuide): Promise<StepRow[]> {
  // getVeiledningSteg returns the guide's steps sorted by steg, then understeg.
  const steps = await getVeiledningSteg(guide.slug);
  const partTitles = partTitlesOf(guide);
  const urls = steps.map((step) => siteUrl(`/veiledning/${guide.slug}/${step.slug}`));
  return Promise.all(
    steps.map(async (step, i) => ({
      id: step.id,
      url: urls[i],
      type: 'steg',
      veiledning: guide.tittel,
      del_nr: step.steg,
      del: partTitles(step.steg),
      steg_nr: step.understeg,
      forrige: urls[i - 1] ?? '',
      neste: urls[i + 1] ?? '',
      ...(await pageFields(step, 'veiledning', step.innholdBlokker)),
    })),
  );
}

// getStegartiklerForSteg returns every stegartikkel, whatever step it is given. Which step
// one belongs to is its parent in the Umbraco tree, the same lookup its URL is built from.
async function stegartikkelRowsByStep(articles: Artikkel[], steps: StepRow[]): Promise<Map<string, Row[]>> {
  const stepsById = new Map(steps.map((step) => [step.id, step]));
  const rows = await Promise.all(byTitle(articles).map((article) => stegartikkelRow(article, stepsById)));
  const byStep = new Map<string, Row[]>();
  for (const row of rows) {
    if (!row) continue;
    const list = byStep.get(row.stepId) ?? [];
    list.push(row.row);
    byStep.set(row.stepId, list);
  }
  return byStep;
}

async function stegartikkelRow(
  article: Artikkel,
  stepsById: Map<string, StepRow>,
): Promise<{ stepId: string; row: Row } | null> {
  const ancestors = await fetchContentAncestorsById(article.id);
  // A published page always has ancestors; none means the lookup failed, and a
  // file that silently lacks the page must not be cached.
  if (ancestors.length === 0) throw new Error(`No ancestors for stegartikkel ${article.id}`);

  const step = stepsById.get(ancestors.find((a) => a.contentType === 'veiledningSteg')?.id ?? '');
  const path = buildUrlForContent({ contentType: 'stegartikkel', id: article.id, properties: { slug: article.slug } }, ancestors);
  if (!step || path === '#') {
    console.warn(`[data] stegartikkel ${article.id} is not under a published step, left out`);
    return null;
  }
  return {
    stepId: step.id,
    row: {
      id: article.id,
      url: siteUrl(path),
      type: 'stegartikkel',
      veiledning: step.veiledning,
      del_nr: step.del_nr,
      del: step.del,
      steg_nr: step.steg_nr,
      forrige: '',
      neste: '',
      ...(await pageFields(article, 'artikkel', article.innhold)),
    },
  };
}

async function enkelRow(enkel: Artikkel): Promise<Row> {
  return {
    id: enkel.id,
    url: siteUrl(`/veiledning/${enkel.slug}`),
    type: 'enkel',
    veiledning: '',
    del_nr: null,
    del: '',
    steg_nr: null,
    forrige: '',
    neste: '',
    ...(await pageFields(enkel, 'artikkel', enkel.innhold)),
  };
}

type Page = Pick<Artikkel | VeiledningSteg, 'tittel' | 'ingress' | 'erNynorsk' | 'publishedAt' | 'updatedAt'>;

async function pageFields(page: Page, kind: BlockKind, blocks: UmbracoBlock[] | undefined): Promise<Row> {
  return {
    tittel: page.tittel,
    ingress: page.ingress ?? '',
    tekst: await blocksToMarkdown(kind, blocks),
    sprak: page.erNynorsk ? 'nn' : 'nb',
    publisert: page.publishedAt || null,
    endret: page.updatedAt || null,
  };
}

// The same conversion as the .md pages, applied to the page's content blocks only:
// title and ingress have their own columns, and the rest of <main> is navigation.
export async function blocksToMarkdown(kind: BlockKind, blocks: UmbracoBlock[] | undefined): Promise<string> {
  const html = await renderBlocksHtml(kind, blocks);
  if (!html.trim()) return '';
  const page = htmlToMarkdown(`<main>${html}</main>`, CANONICAL_SITE_URL);
  if (!page) return '';
  return withoutFrontMatter(page.markdown);
}

function withoutFrontMatter(markdown: string): string {
  const end = markdown.indexOf('\n---\n');
  return (end === -1 ? markdown : markdown.slice(end + '\n---\n'.length)).trim();
}

// The same part titles and fallback as the step page.
function partTitlesOf(guide: VeiledningGuide): (part: number) => string {
  const titles = (guide.stegGruppeTittler || '').split('\n').map((line) => line.trim());
  return (part) => titles[part - 1] || `Steg ${part}`;
}

function siteUrl(path: string): string {
  return `${CANONICAL_SITE_URL}${path}`;
}

function byTitle<T extends { tittel: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.tittel.localeCompare(b.tittel, 'nb'));
}
