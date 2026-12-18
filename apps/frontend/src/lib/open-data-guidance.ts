import type { Column, Dataset } from './open-data';
import {
  buildUrlForContent,
  fetchAncestorsStrictly,
  fetchEveryItem,
  partTitle,
  resolveInternalLinksStrictly,
  sortSteps,
  type Artikkel,
  type UmbracoBlock,
  type VeiledningGuide,
  type VeiledningSteg,
} from './umbraco';
import { htmlToMarkdown } from './html-to-markdown';
import { CANONICAL_SITE_URL } from './prod-hosts';
import { renderBlocksHtml, type BlockKind } from './open-data-guidance-html';

const columns: Column[] = [
  { name: 'id', type: 'string', description: 'Sidens ID i publiseringsløsningen (GUID).', example: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' },
  { name: 'url', type: 'string', description: 'Adressen til siden på ki.norge.no.', example: 'https://ki.norge.no/veiledning/gjor-dataene-ki-klare/forsta-behandling-av-sensitive-personopplysninger' },
  {
    name: 'type',
    type: 'string',
    description:
      'veiledning (forsiden til en veiledning med steg), steg (et steg i veiledningen), stegartikkel (en artikkel under et steg) eller enkel (en veiledning på én side).',
    example: 'steg',
  },
  { name: 'veiledning', type: 'string', description: 'Tittelen på veiledningen siden hører til. Tom for enkle veiledninger.', example: 'Gjør dataene KI-klare' },
  { name: 'del_nr', type: 'int', description: 'Nummeret på delen av veiledningen steget hører til. Tom for forsider og enkle veiledninger.', example: '1' },
  { name: 'del', type: 'string', description: 'Tittelen på delen av veiledningen. Tom for forsider og enkle veiledninger.', example: 'Før du samler inn data' },
  { name: 'steg_nr', type: 'int', description: 'Nummeret på steget innenfor delen. Tom for forsider og enkle veiledninger.', example: '2' },
  { name: 'forrige', type: 'string', description: 'Adressen til forrige steg i veiledningen. Tom for det første steget og for sider som ikke er steg.', example: 'https://ki.norge.no/veiledning/gjor-dataene-ki-klare/finn-ut-hvilke-data-du-trenger' },
  {
    name: 'neste',
    type: 'string',
    description: 'Adressen til neste steg i veiledningen; for en forside, det første steget. Tom for det siste steget og for artikler og enkle veiledninger.', example: 'https://ki.norge.no/veiledning/gjor-dataene-ki-klare/teknisk-dokumentasjon',
  },
  { name: 'tittel', type: 'string', description: 'Sidens tittel.', example: 'Forstå behandling av sensitive personopplysninger' },
  { name: 'ingress', type: 'string', description: 'Sidens ingress.', example: 'Når du utvikler eller bruker KI-systemer må du alltid følge regelverket for personvern hvis du behandler personopplysninger.' },
  { name: 'tekst', type: 'string', description: 'Hele teksten på siden som markdown, uten tittel og ingress. Tom når siden ikke har tekst.', example: 'Særlige kategorier av personopplysninger er sensitive. …' },
  { name: 'sprak', type: 'string', description: 'nb for bokmål, nn for nynorsk.', example: 'nb' },
  { name: 'publisert', type: 'timestamp', description: 'Når siden ble publisert (UTC).', example: '2026-03-04T09:15:00.000Z' },
  { name: 'endret', type: 'timestamp', description: 'Når siden sist ble endret (UTC).', example: '2026-11-20T13:42:10.000Z' },
];

/** The Veiledninger dataset on /data: every guidance page with its full text. */
export const guidanceDataset: Dataset = {
  id: 'veiledninger',
  title: 'Veiledninger',
  description:
    'Alle veiledningssidene på ki.norge.no, én rad per side: forsiden og stegene i de store veiledningene, artiklene under stegene og de enkle veiledningene. Hver rad har hele teksten som markdown, plassen i veiledningen og lenker til forrige og neste steg.',
  updates: 'Når en veiledning publiseres',
  columns,
  formats: ['parquet', 'jsonl'],
  getRows: getGuidanceRows,
};

type Row = Record<string, unknown>;

interface GuidanceContent {
  guides: VeiledningGuide[];
  steps: VeiledningSteg[];
  stepArticles: PlacedArticle[];
  singlePages: Artikkel[];
}

interface PlacedArticle {
  article: Artikkel;
  stepId: string;
  path: string;
}

/**
 * One row per guidance page. For each guide, by title: its overview, then its
 * steps in order, each followed by its step articles. Then the single pages.
 * Any failed read throws, and the file answers 502 rather than being cached incomplete.
 */
export async function getGuidanceRows(): Promise<Row[]> {
  const content = await fetchGuidanceContent();
  const guideRows = await Promise.all(content.guides.map((guide) => rowsOfGuide(guide, content)));
  const singlePageRows = await Promise.all(content.singlePages.map(singlePageRow));
  return [...guideRows.flat(), ...singlePageRows];
}

async function fetchGuidanceContent(): Promise<GuidanceContent> {
  const [guides, steps, articles, singlePages] = await Promise.all([
    fetchEveryItem<VeiledningGuide>('veiledningGuide'),
    fetchEveryItem<VeiledningSteg>('veiledningSteg'),
    fetchEveryItem<Artikkel>('stegartikkel'),
    fetchEveryItem<Artikkel>('enkelVeiledning'),
  ]);
  // One pass over every page, so a target linked from several costs one lookup,
  // and one ancestor lookup per page, shared by links and step article placement.
  const ancestorsOf = memoized(fetchAncestorsStrictly);
  await resolveInternalLinksStrictly([
    ...guides.map((guide) => guide.innholdBlokker),
    ...steps.map((step) => step.innholdBlokker),
    ...[...articles, ...singlePages].map((page) => page.innhold),
  ], ancestorsOf);
  const stepIds = new Set(steps.map((step) => step.id));
  const stepArticles = await placeStepArticles(byTitle(articles), stepIds, ancestorsOf);
  return { guides: byTitle(guides), steps, stepArticles, singlePages: byTitle(singlePages) };
}

async function rowsOfGuide(guide: VeiledningGuide, content: GuidanceContent): Promise<Row[]> {
  const steps = sortSteps(content.steps.filter((step) => step.guideSlug === guide.slug));
  const urls = steps.map((step) => stepUrl(guide, step));
  const stepRows = await Promise.all(steps.map((step, i) => stepRow(guide, step, urls[i - 1], urls[i + 1])));
  const articlesByStep = await stepArticleRowsByStep(content.stepArticles, stepRows);
  const placedRows = stepRows.flatMap((row) => [row, ...(articlesByStep.get(String(row.id)) ?? [])]);
  return [await overviewRow(guide, urls[0]), ...placedRows];
}

// The overview page shows its accordions below the step list, after the other blocks.
async function overviewRow(guide: VeiledningGuide, firstStepUrl: string | undefined): Promise<Row> {
  const blocks = guide.innholdBlokker ?? [];
  const isAccordion = (block: UmbracoBlock) => block.contentType === 'veiledningTrekkspill';
  const parts = await Promise.all([
    blocksToMarkdown('guidance', blocks.filter((block) => !isAccordion(block))),
    blocksToMarkdown('guidance', blocks.filter(isAccordion)),
  ]);
  return {
    id: guide.id,
    url: siteUrl(`/veiledning/${guide.slug}`),
    type: 'veiledning',
    veiledning: guide.tittel,
    del_nr: null,
    del: '',
    steg_nr: null,
    forrige: '',
    neste: firstStepUrl ?? '',
    ...pageFields(guide, parts.filter(Boolean).join('\n\n')),
  };
}

// The site has no link back from a guide's first step to its overview, only the
// breadcrumb every step has, so forrige stays empty there.
async function stepRow(guide: VeiledningGuide, step: VeiledningSteg, previous?: string, next?: string): Promise<Row> {
  return {
    id: step.id,
    url: stepUrl(guide, step),
    type: 'steg',
    veiledning: guide.tittel,
    del_nr: step.steg,
    del: partTitle(guide, step.steg),
    steg_nr: step.understeg,
    forrige: previous ?? '',
    neste: next ?? '',
    ...pageFields(step, await blocksToMarkdown('guidance', step.innholdBlokker)),
  };
}

// Which step an article belongs to is its parent in the Umbraco tree, the same
// lookup its URL is built from.
async function placeStepArticles(articles: Artikkel[], stepIds: Set<string>, ancestorsOf: AncestorLookup): Promise<PlacedArticle[]> {
  const placed = await Promise.all(articles.map((article) => placeStepArticle(article, stepIds, ancestorsOf)));
  return placed.filter((p): p is PlacedArticle => p !== null);
}

async function placeStepArticle(article: Artikkel, stepIds: Set<string>, ancestorsOf: AncestorLookup): Promise<PlacedArticle | null> {
  const ancestors = await ancestorsOf(article.id);
  const stepId = ancestors.find((a) => a.contentType === 'veiledningSteg')?.id ?? '';
  const path = buildUrlForContent({ contentType: 'stegartikkel', id: article.id, properties: { slug: article.slug } }, ancestors);
  if (stepIds.has(stepId) && path !== '#') return { article, stepId, path };
  console.warn(`[data] stegartikkel ${article.id} is not under a published step, left out`);
  return null;
}

async function stepArticleRowsByStep(articles: PlacedArticle[], stepRows: Row[]): Promise<Map<string, Row[]>> {
  const stepsById = new Map(stepRows.map((row) => [String(row.id), row]));
  const mine = articles.filter((placed) => stepsById.has(placed.stepId));
  const rows = await Promise.all(mine.map((placed) => stepArticleRow(placed, stepsById.get(placed.stepId)!)));
  const byStep = new Map<string, Row[]>();
  mine.forEach((placed, i) => byStep.set(placed.stepId, [...(byStep.get(placed.stepId) ?? []), rows[i]]));
  return byStep;
}

async function stepArticleRow({ article, path }: PlacedArticle, step: Row): Promise<Row> {
  return {
    id: article.id,
    url: siteUrl(path),
    type: 'stegartikkel',
    veiledning: step.veiledning,
    del_nr: step.del_nr,
    del: step.del,
    steg_nr: step.steg_nr,
    forrige: '',
    neste: '',
    ...pageFields(article, await blocksToMarkdown('article', article.innhold, article.publishedAt)),
  };
}

async function singlePageRow(page: Artikkel): Promise<Row> {
  return {
    id: page.id,
    url: siteUrl(`/veiledning/${page.slug}`),
    type: 'enkel',
    veiledning: '',
    del_nr: null,
    del: '',
    steg_nr: null,
    forrige: '',
    neste: '',
    ...pageFields(page, await blocksToMarkdown('article', page.innhold, page.publishedAt)),
  };
}

type Page = Pick<Artikkel, 'tittel' | 'ingress' | 'erNynorsk' | 'publishedAt' | 'updatedAt'>;

function pageFields(page: Page, tekst: string): Row {
  return {
    tittel: page.tittel,
    ingress: page.ingress ?? '',
    tekst,
    sprak: page.erNynorsk ? 'nn' : 'nb',
    publisert: page.publishedAt || null,
    endret: page.updatedAt || null,
  };
}

// The same conversion as the .md pages, applied to the page's content blocks only:
// title and ingress have their own columns, and the rest of <main> is navigation.
async function blocksToMarkdown(kind: BlockKind, blocks: UmbracoBlock[] | undefined, defaultDate?: string): Promise<string> {
  const html = await renderBlocksHtml(kind, blocks, defaultDate);
  const page = html.trim() ? htmlToMarkdown(`<main>${html}</main>`, CANONICAL_SITE_URL) : null;
  if (!page) return '';
  const frontMatterEnd = page.markdown.indexOf('\n---\n') + '\n---\n'.length;
  return page.markdown.slice(frontMatterEnd).trim();
}

function stepUrl(guide: VeiledningGuide, step: VeiledningSteg): string {
  return siteUrl(`/veiledning/${guide.slug}/${step.slug}`);
}

type AncestorLookup = typeof fetchAncestorsStrictly;

function memoized(lookup: AncestorLookup): AncestorLookup {
  const results = new Map<string, ReturnType<AncestorLookup>>();
  return (id) => {
    if (!results.has(id)) results.set(id, lookup(id));
    return results.get(id)!;
  };
}

function siteUrl(path: string): string {
  return `${CANONICAL_SITE_URL}${path}`;
}

function byTitle<T extends { tittel: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.tittel.localeCompare(b.tittel, 'nb'));
}
