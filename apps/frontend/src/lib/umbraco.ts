import contentRoutesConfig from '../../../../shared/content-routes.json';
import { tekstliste } from './eksempel-merkelapper';
import { digdirEventLink, withDigdirDetails } from './digdir-events';

const UMBRACO_URL = process.env.UMBRACO_URL || import.meta.env.UMBRACO_URL || 'http://localhost:5000';
const API_KEY = process.env.UMBRACO_API_KEY || import.meta.env.UMBRACO_API_KEY;

// Preview mode options
export interface FetchOptions {
  preview?: boolean;
  locale?: string;
}

// Umbraco Content Delivery API response format
interface UmbracoResponse<T> {
  total: number;
  items: UmbracoItem[];
}

interface UmbracoItem {
  id: string;
  name: string;
  contentType: string;
  createDate: string;
  updateDate: string;
  route: { path: string; startItem: { id: string; path: string } };
  properties: Record<string, unknown>;
  cultures: Record<string, { path: string; startItem: { id: string; path: string } }>;
}

interface UmbracoSingleItem extends UmbracoItem {}

// Block List item from Umbraco Delivery API
export interface UmbracoBlock {
  contentType: string;
  content: Record<string, unknown>;
  // Per-block settings (Umbraco's "Innstillinger" tab on the block editor).
  // Only blocks with a configured settingsElementTypeKey will have this populated.
  // For artikkelTrekkspill, settings.gruppeTittel signals "start a new group with this title".
  settings?: Record<string, unknown>;
}

// Artikkel block types
export interface ArtikkelTekstBlock {
  contentType: 'artikkelTekst';
  innhold: string; // HTML from rich text
}

export interface ArtikkelInfoBoksBlock {
  contentType: 'artikkelInfoBoks';
  tittel?: string;
  innhold: string; // HTML
}

export interface ArtikkelHeroBlock {
  contentType: 'artikkelHero';
  content: { tittel: string; tekst: string };
}

export interface ArtikkelTrekkspillBlock {
  contentType: 'artikkelTrekkspill';
  content: { tittel: string; innhold: string };
}

export interface ArtikkelSitatBlock {
  contentType: 'artikkelSitat';
  content: { sitat: string; kilde?: string };
}

export interface ArtikkelVideoBlock {
  contentType: 'video';
  content: { tittel: string; videoUrl?: string };
}

export interface ArtikkelCalloutBlock {
  contentType: 'artikkelCallout';
  content: { tittel?: string; innhold: string; variant?: 'info' | 'obs' | 'advarsel' | 'suksess' };
}

export interface ArtikkelBildeSeksjonBlock {
  contentType: 'artikkelBildeSeksjon';
  bilde?: UmbracoMedia;
  bildeAlt?: string;
  bildetekst?: string;
}

export interface ArtikkelFremhevingBlock {
  contentType: 'artikkelFremheving';
  content: {
    tittel?: string;
    tekst: string; // HTML from restricted RichText
    bilde?: UmbracoMedia;
    bildeAlt?: string;
    visBakgrunn: boolean;
    visAnforselstegn: boolean;
    kilde?: string;
  };
}

export interface ProsessStegItem {
  tittel?: string; // optional label, defaults to no label if empty (placeholder "Steg" in CMS)
  beskrivelse: string; // HTML from restricted RichText
}

export interface ArtikkelProsessStegBlock {
  contentType: 'artikkelProsessteg';
  content: {
    tittel?: string;
    steg: ProsessStegItem[];
  };
}

export interface ArtikkelBylineBlock {
  contentType: 'artikkelByline';
  content: {
    navn?: string;
    stilling?: string;
    virksomhet?: string;
    dato?: string; // ISO date
  };
}

export interface ArtikkelInnholdFraBlock {
  contentType: 'artikkelInnholdFra';
  content: {
    virksomhet: string;
    dato?: string; // ISO date
  };
}

export interface ArtikkelKontaktkortBlock {
  contentType: 'artikkelKontaktkort';
  content: {
    tittel?: string;
    navn: string;
    stilling?: string;
    virksomhet?: string;
    epost: string;
    telefon?: string;
  };
}

// Veiledning block types (own module catalogue, separate from artikkel)
export interface VeiledningTekstBlock {
  contentType: 'veiledningTekst';
  content: { innhold: string };
}

export interface VeiledningInfoBlock {
  contentType: 'veiledningInfo';
  content: {
    tittel: string;
    innhold: string;
    trekkspill?: { tittel: string; innhold: string }[];
    lesMerTittel?: string;
    lesMerUrl?: string;
  };
}

export interface VeiledningEksempelBlock {
  contentType: 'veiledningEksempel';
  content: { tittel: string; innhold: string };
}

export interface VeiledningObsBlock {
  contentType: 'veiledningObs';
  content: { tittel: string; tekst: string };
}

export interface VeiledningTrekkspillBlock {
  contentType: 'veiledningTrekkspill';
  content: { tittel: string; innhold: string };
}

// Content types matching Umbraco document type schemas
export interface Artikkel {
  /** The editor's override of the publishing date. Empty = not set. */
  publisertDato?: string;
  id: string;
  documentId: string;
  /** The editor's switch for pages written in nynorsk. */
  erNynorsk?: boolean;
  tittel: string;
  slug: string;
  ingress?: string;
  artikkelBilde?: UmbracoMedia;
  lenkekortBilde?: UmbracoMedia;
  bildeAlt?: string;
  bakgrunn?: 'hvit' | 'lyseblaa' | string;
  /** The editor's switch for the table of contents. Missing on types without the field. */
  visInnholdsfortegnelse?: boolean;
  innhold?: UmbracoBlock[];
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export interface EnkelVeiledning extends Artikkel {}

export interface Stegartikkel extends Artikkel {}

export interface Kalenderhendelse {
  id: string;
  documentId: string;
  /** The editor's switch for pages written in nynorsk. */
  erNynorsk?: boolean;
  tittel: string;
  slug: string;
  /** Tag(s), comma separated (e.g. "Frokostseminar, Offentlig"). The CMS alias is still "type". */
  type?: string;
  ingress?: string;
  detaljertBeskrivelse?: UmbracoBlock[];
  startDato: string;
  sluttDato?: string;
  tid?: string;
  /** Short place name. Shown on the cards. */
  sted?: string;
  /** Full street address. Shown only on the event page, never on the cards. */
  adresse?: string;
  /** Optional organiser. Empty = organiser is not shown. */
  arrangor?: string;
  lenke?: string;
  /** Optional price, e.g. "Gratis" or "1 500 kr". Empty = price is not shown. */
  pris?: string;
  /** Live stream embed URL (Vimeo event). Shown until the event is over. */
  direktesending?: string;
  /** Vimeo interaction tools URL (Q&A, polls) for the live stream. */
  interaksjon?: string;
  /** Recording URL. Replaces the live stream once the event is over. */
  opptak?: string;
  /** Event on digdir.no that title, dates and place are fetched from. The card links there. */
  digdirLenke?: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface Kalender {
  id: string;
  documentId: string;
  tittel: string;
  ingress?: string;
  featuredHendelse?: Kalenderhendelse | null;
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface Side extends Artikkel {}

export interface Eksempel extends Artikkel {
  /** Tags the editor has ticked. Empty list = no tag. */
  sektor?: string[];
  kiType?: string[];
  virksomhet?: string;
}

export interface ArtiklerSeksjon {
  contentType: 'artikkelFeatured' | 'artikkelGruppe' | 'artikkelRelatert';
  id: string;
  // Featured: one artikkel reference + optional ingress and image override
  artikkelId?: string;
  ingress?: string;
  bilde?: UmbracoMedia;
  // Gruppe: tittel + columns + 1-6 artikkel references
  tittel?: string;
  antallKolonner?: number;
  artikkelIds?: string[];
  // Relatert (tag only): tittel + 1-3 references + per-card tag
  relatertIds?: string[];
  relatertTags?: Array<string | undefined>;
}

export interface ArtiklerOversikt {
  id: string;
  documentId: string;
  heroTittel?: string;
  heroSubtittel?: string;
  featuredArtikkelId?: string;
  seksjoner?: ArtiklerSeksjon[];
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export interface EksemplerSeksjon {
  contentType: 'eksempelFeatured' | 'eksempelGruppe' | 'eksempelRelatert' | 'eksempelKontakt' | 'eksempelKiTiltak';
  id: string;
  // Featured: one eksempel reference
  eksempelId?: string;
  // Gruppe: tittel + columns + 1-6 eksempel references
  tittel?: string;
  antallKolonner?: number;
  eksempelIds?: string[];
  // Relatert: tittel + 1-3 references (can be artikkel or veiledningGuide)
  relatertIds?: string[];
  // Kontakt: tittel + name + email + job title
  navn?: string;
  epost?: string;
  stilling?: string;
  // Editorial fields from Figma comments. kortFarger does not have a CMS field yet
  // and is undefined today (the frontend falls back to defaults).
  ingress?: string;                              // Featured: manual ingress
  kortTag?: string;                              // Gruppe: tag on each card (default "Eksempel")
  kortFarger?: Array<'dark' | 'light' | undefined>; // Gruppe: per-card colour, aligned with eksempelIds
  relatertTags?: Array<string | undefined>;      // Relatert: per-card tag, aligned with relatertIds
  // KI-tiltak: no fields. The card reads the count from the static dataset itself.
}

export interface EksemplerOversikt {
  id: string;
  documentId: string;
  heroTittel?: string;
  heroIngress?: string;
  seksjoner?: EksemplerSeksjon[];
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
}

export interface VeiledningGuide {
  /** The editor's override of the publishing date. Empty = not set. */
  publisertDato?: string;
  id: string;
  documentId: string;
  /** The editor's switch for pages written in nynorsk. */
  erNynorsk?: boolean;
  tittel: string;
  slug: string;
  ingress?: string;
  innholdBlokker?: UmbracoBlock[];
  stegGruppeTittler?: string;
  seoTittel?: string;
  seoBeskrivelse?: string;
  lenkekortBilde?: UmbracoMedia;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface VeiledningSteg {
  id: string;
  documentId: string;
  /** The editor's switch for pages written in nynorsk. */
  erNynorsk?: boolean;
  tittel: string;
  slug: string;
  guideSlug: string;
  steg: number;
  understeg: number;
  ingress?: string;
  innholdBlokker?: UmbracoBlock[];
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface AccordionSection {
  title: string;
  body: UmbracoBlock[];
}

export interface TipItem {
  tipsTitle: string;
  tipsTekst: UmbracoBlock[];
  tipsBilde?: UmbracoMedia;
}

export interface EventItem {
  eventTittel: string;
  eventDato?: string;
  eventSted?: string;
  eventUrl?: string;
}

// One editor-selected card in forsideAktuelt/forsideLaerAvAndre.
// id = node id of the selected artikkel/eksempel. ingress = optional override.
export interface ForsideKort {
  id?: string;
  ingress?: string;
  // Overrides the image for this card alone. Lives on the block, not on
  // the artikkel, so the front page and /artikler can each show their own image.
  bilde?: UmbracoMedia;
}

// One forside module (block in forside.seksjoner). Flat: all possible fields optional.
export interface ForsideSeksjon {
  contentType: string;
  id: string;
  overskrift?: string;
  overskriftHtml?: string;
  komIGangTekst?: string;
  label?: string;
  tittel?: string;
  ingress?: string;
  lenketekst?: string;
  lenkeUrl?: string;
  illustrasjon?: UmbracoMedia;
  tekst?: string;
  arrangementId?: string;
  veiledningId?: string;
  fremhevetArtikkelId?: string;
  forstaLenkeIds?: string[];
  kort?: ForsideKort[];
  kortTag?: string;
}

export interface Forside {
  id: string;
  documentId: string;
  /** The editor's switch for pages written in nynorsk. */
  erNynorsk?: boolean;
  seksjoner?: ForsideSeksjon[];
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface OmOssSeksjon {
  id: string;
  documentId: string;
  tittel: string;
  slug: string;
  tekst: UmbracoBlock[];
  bilde: UmbracoMedia;
  rekkefolge?: number;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface OmOssSeksjonBlokk {
  tittel: string;
  tekst: string; // HTML from RichText
  bilde?: UmbracoMedia;
  bildeAlt?: string;
}

// Om Oss uses the rich article template (#362): same article header + module block list as artikkel.
export interface OmOss {
  id: string;
  documentId: string;
  /** The editor's switch for pages written in nynorsk. */
  erNynorsk?: boolean;
  tittel: string;
  slug: string;
  ingress: string;
  artikkelBilde?: UmbracoMedia;
  bildeAlt?: string;
  bakgrunn?: string;
  visInnholdsfortegnelse?: boolean;
  innhold?: UmbracoBlock[];
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface Sandkasse {
  id: string;
  documentId: string;
  /** The editor's switch for pages written in nynorsk. */
  erNynorsk?: boolean;
  tittel: string;
  slug: string;
  ingress: string;
  artikkelBilde?: UmbracoMedia;
  bildeAlt?: string;
  bakgrunn?: string;
  visInnholdsfortegnelse?: boolean;
  innhold?: UmbracoBlock[];
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface VeiledningKort {
  tittel: string;
  beskrivelse?: string;
  /** Content picker: id of the selected veiledning/artikkel/eksempel. Resolved to a URL via the pool. Overrides url. */
  lenkeId?: string;
  url?: string;
  ikon?: string;
}

export interface VeiledningOversikt {
  id: string;
  documentId: string;
  heroLabel?: string;
  heroTittel?: string;
  heroTekst?: string;
  heroBilde?: UmbracoMedia;
  seksjon1Tittel?: string;
  seksjon1Kort?: VeiledningKort[];
  seksjon2Tittel?: string;
  seksjon2Kort?: VeiledningKort[];
  seksjon3Tittel?: string;
  seksjon3Kort?: VeiledningKort[];
  eksempelKortTag?: string;
  seoTittel?: string;
  seoBeskrivelse?: string;
  seoBilde?: UmbracoMedia;
  createdAt: string;
  updatedAt: string;
  publishedAt: string;
  locale: string;
}

export interface GlobaleInnstillinger {
  id: string;
  documentId: string;
  cookieTittel?: string;
  cookieTekst?: string;
  cookieJaLabel?: string;
  cookieNeiLabel?: string;
  cookieSekundaerTekst?: string;
  tittel404?: string;
  beskrivelse404?: string;
  tittel503?: string;
  beskrivelse503?: string;
  vedlikeholdEpost?: string;
  footerBeskrivelse?: string;
  footerEpost?: string;
  footerLenke1Tekst?: string;
  footerLenke1Url?: string;
  footerLenke2Tekst?: string;
  footerLenke2Url?: string;
  footerLenke3Tekst?: string;
  footerLenke3Url?: string;
  footerLenke4Tekst?: string;
  footerLenke4Url?: string;
  footerLenke5Tekst?: string;
  footerLenke5Url?: string;
  footerLenke6Tekst?: string;
  footerLenke6Url?: string;
}

export interface UmbracoMedia {
  id: string;
  url: string;
  alternativeText?: string;
  width?: number;
  height?: number;
  focalPoint?: { left: number; top: number };
}

interface CompatResponse<T> {
  data: T[];
  meta: {
    pagination: {
      page: number;
      pageSize: number;
      pageCount: number;
      total: number;
    };
  };
}

// ── Umbraco RichText JSON → HTML converter ──────────────────────

import { applyDsClasses, normalizeNbsp } from './richtext-classes';
import { attributeIsSafe, tagVerdict, urlIsSafe } from './richtext-safety';
import { lagId } from './innholdsfortegnelse';

interface RichTextNode {
  tag: string;
  text?: string;
  attributes?: Record<string, string>;
  elements?: RichTextNode[];
}

export function richTextToHtml(node: RichTextNode): string {
  // Text node
  if (node.tag === '#text') {
    return escapeHtml(normalizeNbsp(node.text || ''));
  }

  // Root node — render children, then tag designsystem classes onto bare
  // elements (Umbraco's RichText emits <ul>/<ol>/<table>/... with no class).
  // Done once at root level so we parse the assembled HTML exactly once per
  // RichText field, not recursively per node.
  if (node.tag === '#root') {
    const inner = (node.elements || []).map(richTextToHtml).join('');
    return applyDsClasses(inner);
  }

  // Comment node
  if (node.tag === '#comment') return '';

  // See lib/richtext-safety.ts. Content from the CMS must not be able to run scripts.
  const verdict = tagVerdict(node.tag);
  if (verdict === 'drop') return '';
  const children = (node.elements || []).map(richTextToHtml).join('');
  if (verdict === 'unwrap') return children;

  // Self-closing tags
  const selfClosing = ['br', 'hr', 'img'];

  // Heading tags — inject id for TOC anchor links
  if (/^h[1-6]$/.test(node.tag)) {
    const text = nodeToPlainText(node);
    const id = lagId(text);
    const attrs = renderAttributes(node.attributes);
    return `<${node.tag}${attrs} id="${id}">${children}</${node.tag}>`;
  }

  const attrs = renderAttributes(node.attributes);

  if (selfClosing.includes(node.tag)) {
    return `<${node.tag}${attrs} />`;
  }

  return `<${node.tag}${attrs}>${children}</${node.tag}>`;
}

/** Extract plain text from a RichText AST node (used for heading id generation) */
function nodeToPlainText(node: RichTextNode): string {
  if (node.tag === '#text') return node.text || '';
  if (node.tag === '#comment') return '';
  return (node.elements || []).map(nodeToPlainText).join('');
}

function renderAttributes(attrs?: Record<string, unknown>): string {
  if (!attrs || Object.keys(attrs).length === 0) return '';

  const out: string[] = [];

  // Tiptap stores internal links with a `route: { path, queryString, ... }`
  // metadata object as an "attribute." Browsers don't understand it.
  //
  // Umbraco's route.path is the content tree path built from auto-generated URL
  // segments (e.g. "/gjoer-dataene-ki-klare/...") and lacks our frontend route
  // prefix (e.g. "/veiledning/..."). Our pages route by the editor-controlled
  // `slug` field, not the URL segment. We therefore emit a placeholder href
  // and stash destinationId/Type on data-attrs; enrichBlocksInternalLinks
  // resolves them to the correct frontend URL after fetch.
  const route = attrs.route as undefined | { path?: string; queryString?: string };
  const destinationId = typeof attrs.destinationId === 'string' ? attrs.destinationId : '';
  const destinationType = typeof attrs.destinationType === 'string' ? attrs.destinationType : '';
  const isMediaLink = destinationType === 'media'
    || (typeof route?.path === 'string' && route.path.startsWith('/media'));

  if (route && typeof route.path === 'string') {
    if (destinationId && !isMediaLink) {
      out.push(' href="#"');
      out.push(` data-internal-link-id="${escapeHtml(destinationId)}"`);
      out.push(` data-internal-link-type="${escapeHtml(destinationType)}"`);
      if (typeof route.queryString === 'string' && route.queryString) {
        out.push(` data-internal-link-query="${escapeHtml(route.queryString)}"`);
      }
    } else {
      const href = route.path + (typeof route.queryString === 'string' ? route.queryString : '');
      if (urlIsSafe(href)) out.push(` href="${escapeHtml(href)}"`);
    }
  }

  for (const [key, value] of Object.entries(attrs)) {
    // Skip Umbraco-internal metadata that's not a real HTML attribute
    if (key === 'route' || key === 'destinationId' || key === 'destinationType' ||
        key === 'linkType' || key === 'router-slot' || key === 'type') {
      continue;
    }
    // Already handled the link case above; skip if Tiptap stored an `href` too
    if (key === 'href' && route) continue;
    // Defensive: skip any non-scalar value to avoid crashing on unexpected
    // shapes from future Tiptap versions
    if (value == null) continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
    if (!attributeIsSafe(key, String(value))) continue;
    out.push(` ${key}="${escapeHtml(String(value))}"`);
  }
  return out.join('');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Generic fetch for Umbraco Content Delivery API v2 ───────────

const API_BASE = `${UMBRACO_URL}/umbraco/delivery/api/v2/content`;

async function fetchCollection<T>(
  contentType: string,
  options: FetchOptions & {
    filter?: string;
    sort?: string | string[];
    skip?: number;
    take?: number;
  } = {}
): Promise<CompatResponse<T>> {
  const headers: HeadersInit = {
    'Accept': 'application/json',
  };

  // Only send Accept-Language if content has culture variants
  if (options.locale) {
    headers['Accept-Language'] = options.locale;
  }

  if (options.preview && API_KEY) {
    headers['Api-Key'] = API_KEY;
    // The Umbraco Delivery API only delivers drafts with the Preview header (not the ?preview query).
    headers['Preview'] = 'true';
  }

  const params = new URLSearchParams();
  params.set('filter', `contentType:${contentType}`);
  if (options.filter) {
    params.append('filter', options.filter);
  }
  for (const sort of [options.sort ?? []].flat()) {
    params.append('sort', sort);
  }
  // The Delivery API returns only 10 items when take is omitted. The pages use
  // these collections as a lookup pool for editor-selected pickers, so a low
  // implicit limit makes selected content drop silently. Fetch plenty.
  params.set('take', String(options.take || 100));
  if (options.skip) {
    params.set('skip', String(options.skip));
  }
  if (options.preview) {
    params.set('preview', 'true');
  }

  const url = `${API_BASE}?${params.toString()}`;

  try {
    const res = await fetch(url, { headers });

    if (!res.ok) {
      throw new Error(`Umbraco API error: ${res.status} ${res.statusText}`);
    }

    const data: UmbracoResponse<T> = await res.json();

    return {
      data: data.items.map((item) => mapItem<T>(item, contentType)),
      meta: {
        pagination: {
          page: 1,
          pageSize: options.take || data.total,
          pageCount: 1,
          total: data.total,
        },
      },
    };
  } catch (error) {
    console.error(`Failed to fetch from Umbraco: ${contentType}`, error);
    throw error;
  }
}

async function fetchBySlug<T>(
  contentType: string,
  slug: string,
  options: FetchOptions = {}
): Promise<T | null> {
  // Umbraco Delivery API doesn't support filtering by custom properties.
  // Fetch all items of the type and find by slug client-side.
  // This is fine for small content sets (< 100 items).
  const result = await fetchCollection<T>(contentType, {
    ...options,
    take: 100,
  });
  const item = result.data.find((item: any) => item.slug === slug);
  return item || null;
}

// ── Internal link resolution ────────────────────────────────────
//
// Rich-text editor output for internal content links is unusable verbatim:
// Umbraco's route.path uses auto-generated URL segments (e.g. "/gjoer-...")
// and lacks our frontend route prefix ("/veiledning/..."). richTextToHtml
// emits placeholders (href="#" + data-internal-link-id/type) and we resolve
// them here once we've fetched the article — translating destinationId to
// the canonical /veiledning/{guide.slug}/{step.slug}/{stegartikkel.slug}
// shape (and equivalents for other content types).

interface ResolvedContentItem {
  id: string;
  name?: string;
  contentType: string;
  properties: Record<string, unknown>;
}

async function deliveryApiFetch<T>(path: string, options: FetchOptions = {}): Promise<T | null> {
  const headers: HeadersInit = { 'Accept': 'application/json' };
  if (options.locale) headers['Accept-Language'] = options.locale;
  if (options.preview && API_KEY) {
    headers['Api-Key'] = API_KEY;
    headers['Preview'] = 'true';
  }
  try {
    const res = await fetch(`${API_BASE}${path}`, { headers });
    if (!res.ok) return null;
    return await res.json() as T;
  } catch (error) {
    console.error(`Failed to fetch from Umbraco Delivery API: ${path}`, error);
    return null;
  }
}

async function fetchContentItemById(id: string, options: FetchOptions = {}): Promise<ResolvedContentItem | null> {
  const previewSuffix = options.preview ? '?preview=true' : '';
  return deliveryApiFetch<ResolvedContentItem>(`/item/${id}${previewSuffix}`, options);
}

/**
 * Fetches any published content as a link card, regardless of type.
 * The Aktuelt module lets the editor point to anything in the content tree, including steg and
 * stegartikler nested under a guide. The URL is resolved via the shared
 * route table, which fetches ancestors when the pattern needs them.
 *
 * Returns null when the type has no route mapping or an ancestor does not exist,
 * so the card can be dropped instead of linking to "#".
 */
export async function hentKortKandidat(
  id: string,
  options: FetchOptions = {},
): Promise<{ id: string; tittel: string; href: string; ingress?: string; lenkekortBilde?: UmbracoMedia; artikkelBilde?: UmbracoMedia; publishedAt?: string; erNynorsk: boolean } | null> {
  const item = await fetchContentItemById(id, options);
  if (!item) return null;
  // A digdir event has no page here, but the editor's card can still link to it on digdir.no.
  // Its tittel is optional, so the node name stands in.
  const digdirLink = digdirEventLink(item);
  const href = digdirLink ?? await resolveContentUrl(item, CONTENT_ROUTES, options);
  if (!href) return null;
  const p = item.properties ?? {};
  return {
    id: item.id,
    tittel: (p.tittel as string) || (digdirLink ? item.name ?? '' : ''),
    href,
    ingress: (p.ingress as string) || undefined,
    lenkekortBilde: mapMedia(p.lenkekortBilde),
    artikkelBilde: mapMedia(p.artikkelBilde),
    publishedAt: (item as any).createDate || undefined,
    erNynorsk: p.erNynorsk === true,
  };
}

export async function fetchContentAncestorsById(id: string, options: FetchOptions = {}): Promise<ResolvedContentItem[]> {
  const previewSuffix = options.preview ? '&preview=true' : '';
  const data = await deliveryApiFetch<UmbracoResponse<ResolvedContentItem>>(
    `?fetch=ancestors:${id}${previewSuffix}`,
    options,
  );
  return data?.items ?? [];
}

// Route patterns loaded from /shared/content-routes.json — single source of truth
// shared with the CMS preview-URL provider. See HeadlessPreviewUrlProvider.cs.
const CONTENT_ROUTES: Record<string, string> = contentRoutesConfig.routes;
const ANCESTOR_TOKEN_RE = /\{([a-zA-Z][a-zA-Z0-9]*)\.slug\}/g;

// Content types whose pattern references an ancestor's slug — i.e. resolver must
// fetch ancestors before building the URL. Derived from the patterns themselves
// so adding a new nested type only requires editing content-routes.json.
export const NEEDS_ANCESTORS: Set<string> = new Set(
  Object.entries(CONTENT_ROUTES)
    .filter(([, pattern]) => /\{[a-zA-Z][a-zA-Z0-9]*\.slug\}/.test(pattern))
    .map(([type]) => type),
);

const warnedMissingType = new Set<string>();

/**
 * Interpolates a content-type's route pattern with item slug and ancestor slugs.
 * Returns '#' if the content type is unmapped (with one-time console.warn) or
 * if a required ancestor slug cannot be resolved.
 */
export function buildUrlForContent(
  item: { contentType: string; id?: string; properties?: Record<string, unknown> },
  ancestors: Array<{ contentType: string; properties?: Record<string, unknown> }>,
  routeMap: Record<string, string> = CONTENT_ROUTES,
): string {
  const pattern = routeMap[item.contentType];
  if (!pattern) {
    if (!warnedMissingType.has(item.contentType)) {
      console.warn(`[umbraco] No route mapping for contentType "${item.contentType}" — falling back to "#". Add it to shared/content-routes.json.`);
      warnedMissingType.add(item.contentType);
    }
    return '#';
  }

  const slug = (item.properties?.slug as string | undefined) ?? '';
  const ancestorSlugByType = new Map<string, string>();
  for (const a of ancestors) {
    ancestorSlugByType.set(a.contentType, (a.properties?.slug as string | undefined) ?? '');
  }

  let unresolved: string | null = null;
  const resolved = pattern.replace(/\{([a-zA-Z][a-zA-Z0-9]*)(?:\.slug)?\}/g, (_match, key) => {
    if (key === 'slug') return slug;
    const ancestorSlug = ancestorSlugByType.get(key);
    if (!ancestorSlug) { unresolved = key; return ''; }
    return ancestorSlug;
  });

  if (unresolved) {
    console.warn(`[umbraco] Cannot resolve URL for ${item.contentType} (id=${item.id ?? '?'}): missing ancestor "${unresolved}". Pattern: ${pattern}`);
    return '#';
  }
  return resolved;
}

// True when a route pattern references an ancestor slug (e.g. {veiledningGuide.slug}),
// meaning the resolver must fetch ancestors before it can build the URL.
const ANCESTOR_TOKEN_TEST = /\{[a-zA-Z][a-zA-Z0-9]*\.slug\}/;

/**
 * Resolves a Delivery API content node to a frontend path via the shared route
 * map. Fetches ancestors only when the pattern needs an ancestor slug. Returns
 * null when the content type has no route mapping, or when a required ancestor
 * cannot be resolved — so callers (sitemap, link resolution) can simply skip
 * the node instead of emitting a broken "#".
 */
export async function resolveContentUrl(
  item: { contentType: string; id: string; properties?: Record<string, unknown> },
  routeMap: Record<string, string> = CONTENT_ROUTES,
  options: FetchOptions = {},
): Promise<string | null> {
  const pattern = routeMap[item.contentType];
  if (!pattern) return null;
  // Shown only as a card that links to digdir.no, so it has no page here to list.
  if (digdirEventLink(item)) return null;
  const ancestors = ANCESTOR_TOKEN_TEST.test(pattern)
    ? await fetchContentAncestorsById(item.id, options)
    : [];
  const url = buildUrlForContent(item, ancestors, routeMap);
  return url === '#' ? null : url;
}

// Minimal projection of a published node, enough to resolve its sitemap URL.
// `name` is the node name in Umbraco, used as the title fallback in llms.txt when
// the type has no `tittel` field (the overview pages only have heroTittel).
export interface RawContentNode {
  id: string;
  name?: string;
  contentType: string;
  updateDate?: string;
  properties?: Record<string, unknown>;
}

/**
 * Paginated crawl of the entire published content tree, regardless of type.
 * The Delivery API caps page size, so loop on take/skip until we have pulled
 * `total`. Returns whatever was collected; a failed page stops the crawl rather
 * than emptying the result, so one bad request cannot wipe out the sitemap.
 */
export async function fetchAllPublishedContent(options: FetchOptions = {}): Promise<RawContentNode[]> {
  const PAGE_SIZE = 100;
  const all: RawContentNode[] = [];
  let skip = 0;
  let total = Number.POSITIVE_INFINITY;

  while (skip < total) {
    const params = new URLSearchParams({ take: String(PAGE_SIZE), skip: String(skip) });
    const data = await deliveryApiFetch<UmbracoResponse<unknown>>(`?${params.toString()}`, options);
    if (!data) break;
    const items = data.items ?? [];
    for (const item of items) {
      all.push({
        id: item.id,
        name: item.name,
        contentType: item.contentType,
        updateDate: item.updateDate,
        properties: item.properties,
      });
    }
    total = typeof data.total === 'number' ? data.total : all.length;
    // Guard against a non-advancing loop if the API returns fewer than expected.
    if (items.length === 0) break;
    skip += items.length;
  }

  return all;
}

export function collectInternalLinkIds(html: string): Set<string> {
  const ids = new Set<string>();
  const re = /data-internal-link-id="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) ids.add(m[1]);
  return ids;
}

export function replaceInternalLinks(html: string, urls: Map<string, string>): string {
  // Anchor open tag: <a ...>. Placeholder has href="#" plus data-internal-link-id.
  // Rewrite href to the resolved URL and strip the data-internal-link-* attrs.
  return html.replace(/<a\b[^>]*>/g, (tag) => {
    const idMatch = tag.match(/data-internal-link-id="([^"]+)"/);
    if (!idMatch) return tag;
    const id = idMatch[1];
    const queryMatch = tag.match(/data-internal-link-query="([^"]*)"/);
    const query = queryMatch ? queryMatch[1] : '';
    const resolvedUrl = urls.get(id);
    const href = resolvedUrl ? resolvedUrl + query : '#';
    return tag
      .replace(/\shref="#"/, ` href="${escapeHtml(href)}"`)
      .replace(/\sdata-internal-link-(id|type|query)="[^"]*"/g, '');
  });
}

async function resolveInternalLinkUrls(
  ids: Iterable<string>,
  options: FetchOptions,
  cache: Map<string, string>,
): Promise<Map<string, string>> {
  const pending = [...ids].filter(id => !cache.has(id));
  if (pending.length === 0) return cache;

  await Promise.all(pending.map(async (id) => {
    const item = await fetchContentItemById(id, options);
    if (!item) {
      cache.set(id, '#');
      return;
    }
    const ancestors = NEEDS_ANCESTORS.has(item.contentType)
      ? await fetchContentAncestorsById(id, options)
      : [];
    cache.set(id, buildUrlForContent(item, ancestors));
  }));

  return cache;
}

type RteField = { get: () => string; set: (v: string) => void };

/**
 * Walks any value recursively and yields a settable accessor for every string
 * that contains the internal-link marker. Field-agnostic so new RTE-bearing
 * shapes (new block types, nested arrays) work without code changes here.
 */
export function collectRteFields(root: unknown): RteField[] {
  const fields: RteField[] = [];
  const MARKER = 'data-internal-link-id="';

  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const child = value[i];
        if (typeof child === 'string') {
          if (child.includes(MARKER)) {
            fields.push({ get: () => value[i] as string, set: (s) => { value[i] = s; } });
          }
        } else if (child && typeof child === 'object') {
          walk(child);
        }
      }
      return;
    }
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      for (const key of Object.keys(obj)) {
        const child = obj[key];
        if (typeof child === 'string') {
          if (child.includes(MARKER)) {
            fields.push({ get: () => obj[key] as string, set: (s) => { obj[key] = s; } });
          }
        } else if (child && typeof child === 'object') {
          walk(child);
        }
      }
    }
  };

  walk(root);
  return fields;
}

/**
 * Resolves internal-link placeholders (href="#" + data-internal-link-id, emitted
 * by richTextToHtml) to real frontend URLs in every RTE string field found
 * anywhere under `root`, mutating in-place. Works on any shape — a block tree, a
 * mapped settings object, nested arrays — via collectRteFields. Uses an optional
 * shared cache so repeated targets cost a single Delivery API round-trip.
 */
export async function enrichRteInternalLinks(
  root: unknown,
  options: FetchOptions = {},
  cache: Map<string, string> = new Map(),
): Promise<void> {
  const fields = collectRteFields(root);
  if (fields.length === 0) return;

  const ids = new Set<string>();
  for (const f of fields) {
    for (const id of collectInternalLinkIds(f.get())) ids.add(id);
  }
  if (ids.size === 0) return;

  await resolveInternalLinkUrls(ids, options, cache);
  for (const f of fields) {
    const html = f.get();
    if (html.includes('data-internal-link-id="')) {
      f.set(replaceInternalLinks(html, cache));
    }
  }
}

/**
 * Walks a UmbracoBlock[] tree mutating HTML fields in-place, replacing internal
 * link placeholders with resolved frontend URLs. Thin wrapper over
 * enrichRteInternalLinks for the article/veiledning call sites.
 */
export async function enrichBlocksInternalLinks(
  blocks: UmbracoBlock[] | undefined,
  options: FetchOptions = {},
  cache: Map<string, string> = new Map(),
): Promise<void> {
  if (!blocks || blocks.length === 0) return;
  await enrichRteInternalLinks(blocks, options, cache);
}

// ── Complete and strict reads, for the open data files ──────────
//
// A page tolerates a failed lookup: a link becomes "#" and the page renders. A
// file cached for everyone must not, so these throw on every failure but a 404,
// and read a content type to the end instead of stopping at one page.

const PAGE_SIZE = 100;
// Without a sort the order may change between pages. Creation date keeps it
// when an item is published during the read; the name breaks ties.
const STABLE_ORDER = ['createDate:asc', 'name:asc'];

/**
 * Every published item of a content type, read page by page. Throws when the
 * pages repeat an item, or give fewer distinct items than Umbraco reports, as
 * when content changes during the read.
 */
export async function fetchEveryItem<T extends { id: string }>(contentType: string): Promise<T[]> {
  const items = new Map<string, T>();
  let read = 0;
  for (;;) {
    const page = await fetchCollection<T>(contentType, { skip: read, take: PAGE_SIZE, sort: STABLE_ORDER });
    read += page.data.length;
    for (const item of page.data) items.set(item.id, item);
    const total = page.meta.pagination.total;
    if (items.size !== read) throw new Error(`Umbraco repeated a ${contentType} between pages`);
    if (read >= total) return [...items.values()];
    if (page.data.length === 0) throw new Error(`Umbraco gave ${read} of ${total} ${contentType}`);
  }
}

/** The ancestors of a content item, nearest last as the Delivery API gives them. Throws on any failure. */
export async function fetchAncestorsStrictly(id: string): Promise<ResolvedContentItem[]> {
  const data = await strictDeliveryApiFetch<UmbracoResponse<ResolvedContentItem>>(`?fetch=ancestors:${id}`);
  if (!data) throw new Error(`Umbraco found no ancestors for ${id}`);
  return data.items ?? [];
}

/**
 * Resolves the internal links in every rich text field under `root`, like
 * enrichRteInternalLinks, but a failed lookup throws. A link to a page that is
 * gone (404) is removed and its text kept, rather than pointing to "#".
 */
export async function resolveInternalLinksStrictly(
  root: unknown,
  ancestorsOf: (id: string) => Promise<ResolvedContentItem[]> = fetchAncestorsStrictly,
): Promise<void> {
  const fields = collectRteFields(root);
  const ids = new Set(fields.flatMap((field) => [...collectInternalLinkIds(field.get())]));
  const urls = new Map<string, string>();
  await Promise.all([...ids].map(async (id) => {
    const url = await strictContentUrl(id, ancestorsOf);
    if (url) urls.set(id, url);
  }));
  const gone = new Set([...ids].filter((id) => !urls.has(id)));
  for (const field of fields) field.set(replaceInternalLinks(removeLinks(field.get(), gone), urls));
}

async function strictContentUrl(
  id: string,
  ancestorsOf: (id: string) => Promise<ResolvedContentItem[]>,
): Promise<string | null> {
  const item = await strictDeliveryApiFetch<ResolvedContentItem>(`/item/${id}`);
  if (!item) return null;
  const ancestors = NEEDS_ANCESTORS.has(item.contentType) ? await ancestorsOf(id) : [];
  const url = buildUrlForContent(item, ancestors);
  return url === '#' ? null : url;
}

function removeLinks(html: string, ids: Set<string>): string {
  if (ids.size === 0) return html;
  return html.replace(/<a\b[^>]*data-internal-link-id="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (link, id, text) =>
    ids.has(id) ? text : link,
  );
}

async function strictDeliveryApiFetch<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { 'Accept': 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Umbraco Delivery API error ${res.status} for ${path}`);
  return await res.json() as T;
}

// ── Map Umbraco item to our content type interfaces ─────────────

function mapItem<T>(item: UmbracoItem, contentType: string): T {
  const props = item.properties;

  // publishedAt is createDate, not updateDate. With updateDate the
  // "Publisert" date moved every time an editor fixed a typo, and in
  // prod 5 of 36 nodes were off by more than 30 days, the worst by 88 days.
  // The Delivery API does not expose first publication, only createDate and
  // updateDate, so createDate is the closest we get. Kalenderhendelser
  // already did this, see the mapping further down the file.
  const base = {
    id: item.id,
    documentId: item.id,
    createdAt: item.createDate,
    updatedAt: item.updateDate,
    publishedAt: item.createDate,
    locale: Object.keys(item.cultures || {})[0] || 'nb-NO',
    erNynorsk: props.erNynorsk === true,
  };

  switch (contentType) {
    case 'eksempler':
      return {
        ...base,
        heroTittel: props.heroTittel as string || '',
        heroIngress: props.heroIngress as string || '',
        seksjoner: mapEksemplerSeksjoner(props.seksjoner),
        seoTittel: props.seoTittel as string || '',
        seoBeskrivelse: props.seoBeskrivelse as string || '',
        seoBilde: mapMedia(props.seoBilde),
      } as T;

    case 'artikler': {
      const featured = props.featuredArtikkel as { id?: string } | Array<{ id?: string }> | undefined;
      const featuredNode = Array.isArray(featured) ? featured[0] : featured;
      return {
        ...base,
        heroTittel: props.heroTittel as string || '',
        heroSubtittel: props.heroSubtittel as string || '',
        featuredArtikkelId: featuredNode?.id || undefined,
        seksjoner: mapArtiklerSeksjoner(props.seksjoner),
        seoTittel: props.seoTittel as string || '',
        seoBeskrivelse: props.seoBeskrivelse as string || '',
        seoBilde: mapMedia(props.seoBilde),
      } as T;
    }

    case 'artikkel':
    case 'eksempel':
    case 'enkelVeiledning':
    case 'stegartikkel':
    case 'side': {
      const innhold = mapArtikkelBlocks(props.innhold);
      const publisertDato = props.publisertDato as string || '';
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        slug: props.slug as string || '',
        ingress: props.ingress as string || '',
        artikkelBilde: mapMedia(props.artikkelBilde),
        lenkekortBilde: mapMedia(props.lenkekortBilde),
        bildeAlt: props.bildeAlt as string || '',
        bakgrunn: bakgrunnKey(props.bakgrunn) || 'accent',
        visInnholdsfortegnelse: props.visInnholdsfortegnelse === true,
        publisertDato,
        // The date is resolved here, not at each call site. Then a card, an
        // article page and a sort cannot show three different dates for the same page.
        // createdAt keeps the raw creation date.
        publishedAt:
          velgPublisertDato({ publisertDato, publishedAt: base.publishedAt, innhold }) ??
          base.publishedAt,
        innhold,
        seoTittel: props.seoTittel as string || '',
        seoBeskrivelse: props.seoBeskrivelse as string || '',
        seoBilde: mapMedia(props.seoBilde),
        ...(contentType === 'eksempel' && {
          sektor: tekstliste(props.sektor),
          kiType: tekstliste(props.kiType),
          virksomhet: (props.virksomhet as string)?.trim() || undefined,
        }),
      } as T;
    }

    case 'kalenderhendelse':
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        slug: props.slug as string || '',
        type: props.type as string || undefined,
        ingress: props.ingress as string || '',
        detaljertBeskrivelse: mapRichText(props.detaljertBeskrivelse),
        startDato: props.startDato as string || '',
        sluttDato: props.sluttDato as string || undefined,
        tid: props.tid as string || undefined,
        sted: props.sted as string || undefined,
        adresse: props.adresse as string || undefined,
        arrangor: props.arrangor as string || undefined,
        lenke: props.lenke as string || undefined,
        pris: props.pris as string || undefined,
        direktesending: (props.direktesending as string)?.trim() || undefined,
        interaksjon: (props.interaksjon as string)?.trim() || undefined,
        opptak: (props.opptak as string)?.trim() || undefined,
        digdirLenke: (props.digdirLenke as string)?.trim() || undefined,
      } as T;

    case 'kalender':
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        ingress: props.ingress as string || '',
        featuredHendelse: mapFeaturedHendelse(props.featuredHendelse),
        seoTittel: props.seoTittel as string || '',
        seoBeskrivelse: props.seoBeskrivelse as string || '',
        seoBilde: mapMedia(props.seoBilde),
      } as T;



    case 'veiledningGuide':
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        slug: props.slug as string || '',
        ingress: props.ingress as string || '',
        publisertDato: props.publisertDato as string || '',
        // Guides have no byline block, but the same chain applies.
        publishedAt:
          velgPublisertDato({
            publisertDato: props.publisertDato as string || '',
            publishedAt: base.publishedAt,
          }) ?? base.publishedAt,
        innholdBlokker: mapVeiledningBlocks(props.innholdBlokker),
        lenkekortBilde: mapMedia(props.lenkekortBilde),
        stegGruppeTittler: props.stegGruppeTittler as string || '',
        seoTittel: props.seoTittel as string || '',
        seoBeskrivelse: props.seoBeskrivelse as string || '',
        seoBilde: mapMedia(props.seoBilde),
      } as T;

    case 'veiledningSteg':
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        slug: props.slug as string || '',
        guideSlug: props.guideSlug as string || '',
        steg: props.steg as number || 0,
        understeg: props.understeg as number || 0,
        ingress: props.ingress as string || '',
        innholdBlokker: mapVeiledningBlocks(props.innholdBlokker),
      } as T;

    case 'forside':
      return {
        ...base,
        seksjoner: mapForsideSeksjoner(props.seksjoner),
        seoTittel: props.seoTittel as string || undefined,
        seoBeskrivelse: props.seoBeskrivelse as string || undefined,
        seoBilde: mapMedia(props.seoBilde),
      } as T;

    case 'omOssSeksjon':
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        slug: props.slug as string || '',
        tekst: mapRichText(props.tekst),
        bilde: mapMedia(props.bilde),
        rekkefolge: props.rekkefolge as number || 0,
      } as T;

    case 'omOss':
      // Rich article template (#362): article header + innhold block list, like artikkel/sandkasse.
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        slug: props.slug as string || 'om-oss',
        ingress: props.ingress as string || '',
        artikkelBilde: mapMedia(props.artikkelBilde),
        bildeAlt: props.bildeAlt as string || '',
        bakgrunn: bakgrunnKey(props.bakgrunn) || 'accent',
        visInnholdsfortegnelse: props.visInnholdsfortegnelse === true,
        innhold: mapArtikkelBlocks(props.innhold),
        seoTittel: props.seoTittel as string || undefined,
        seoBeskrivelse: props.seoBeskrivelse as string || undefined,
        seoBilde: mapMedia(props.seoBilde),
      } as T;

    case 'sandkasse':
      return {
        ...base,
        tittel: props.tittel as string || item.name,
        slug: props.slug as string || 'sandkasse',
        ingress: props.ingress as string || '',
        artikkelBilde: mapMedia(props.artikkelBilde),
        bildeAlt: props.bildeAlt as string || '',
        bakgrunn: bakgrunnKey(props.bakgrunn) || 'accent',
        visInnholdsfortegnelse: props.visInnholdsfortegnelse === true,
        innhold: mapArtikkelBlocks(props.innhold),
        seoTittel: props.seoTittel as string || undefined,
        seoBeskrivelse: props.seoBeskrivelse as string || undefined,
        seoBilde: mapMedia(props.seoBilde),
      } as T;

    case 'veiledningOversikt':
    case 'veiledninger':
      // veiledninger container now has the same fields as the old standalone Oversikt.
      // Both cases mapped identically so transitional content still works.
      return {
        ...base,
        heroLabel: props.heroLabel as string || undefined,
        heroTittel: props.heroTittel as string || undefined,
        heroTekst: props.heroTekst as string || undefined,
        heroBilde: mapMedia(props.heroBilde),
        seksjon1Tittel: props.seksjon1Tittel as string || undefined,
        seksjon1Kort: mapVeiledningKort(props.seksjon1Kort),
        seksjon2Tittel: props.seksjon2Tittel as string || undefined,
        seksjon2Kort: mapVeiledningKort(props.seksjon2Kort),
        seksjon3Tittel: props.seksjon3Tittel as string || undefined,
        seksjon3Kort: mapVeiledningKort(props.seksjon3Kort),
        eksempelKortTag: props.eksempelKortTag as string || undefined,
        seoTittel: props.seoTittel as string || undefined,
        seoBeskrivelse: props.seoBeskrivelse as string || undefined,
        seoBilde: mapMedia(props.seoBilde),
      } as T;

    case 'globaleInnstillinger':
      return {
        ...base,
        cookieTittel: props.cookieTittel as string || '',
        cookieTekst: richTextHtml(props.cookieTekst),
        cookieJaLabel: props.cookieJaLabel as string || '',
        cookieNeiLabel: props.cookieNeiLabel as string || '',
        cookieSekundaerTekst: richTextHtml(props.cookieSekundaerTekst),
        tittel404: props.tittel404 as string || '',
        beskrivelse404: props.beskrivelse404 as string || '',
        tittel503: props.tittel503 as string || '',
        beskrivelse503: props.beskrivelse503 as string || '',
        vedlikeholdEpost: props.vedlikeholdEpost as string || '',
        footerBeskrivelse: props.footerBeskrivelse as string || undefined,
        footerEpost: props.footerEpost as string || undefined,
        footerLenke1Tekst: props.footerLenke1Tekst as string || undefined,
        footerLenke1Url: props.footerLenke1Url as string || undefined,
        footerLenke2Tekst: props.footerLenke2Tekst as string || undefined,
        footerLenke2Url: props.footerLenke2Url as string || undefined,
        footerLenke3Tekst: props.footerLenke3Tekst as string || undefined,
        footerLenke3Url: props.footerLenke3Url as string || undefined,
        footerLenke4Tekst: props.footerLenke4Tekst as string || undefined,
        footerLenke4Url: props.footerLenke4Url as string || undefined,
        footerLenke5Tekst: props.footerLenke5Tekst as string || undefined,
        footerLenke5Url: props.footerLenke5Url as string || undefined,
        footerLenke6Tekst: props.footerLenke6Tekst as string || undefined,
        footerLenke6Url: props.footerLenke6Url as string || undefined,
      } as T;

    default:
      return { ...base, ...props } as T;
  }
}

// ── Mapping helpers ─────────────────────────────────────────────

/**
 * Map artikkel innhold from Block List format to UmbracoBlock[].
 * Handles different block content types: artikkelTekst, artikkelInfoBoks, artikkelHero, artikkelBildeSeksjon.
 */
function mapArtikkelBlocks(value: unknown): UmbracoBlock[] {
  // Handle Block List format: { items: [{ content: { contentType, properties } }] }
  const items = (value as any)?.items;
  if (Array.isArray(items)) {
    return items.map((block: any) => {
      const content = block.content || block;
      const ct = content.contentType || 'artikkelTekst';
      const props = content.properties || content;

      if (ct === 'artikkelTekst') {
        const richText = props.innhold;
        const html = richText?.tag === '#root' ? richTextToHtml(richText) : (typeof richText === 'string' ? richText : '');
        return { contentType: 'artikkelTekst', content: { innhold: html } };
      }
      if (ct === 'artikkelInfoBoks') {
        const richText = props.innhold;
        const html = richText?.tag === '#root' ? richTextToHtml(richText) : (typeof richText === 'string' ? richText : '');
        return { contentType: 'artikkelInfoBoks', content: { tittel: props.tittel || '', innhold: html } };
      }
      if (ct === 'artikkelHero') {
        const richText = props.tekst;
        const html = richText?.tag === '#root' ? richTextToHtml(richText) : (typeof richText === 'string' ? richText : '');
        return { contentType: 'artikkelHero', content: { tittel: props.tittel || '', tekst: html } };
      }
      if (ct === 'artikkelTrekkspill') {
        const richText = props.innhold;
        const html = richText?.tag === '#root' ? richTextToHtml(richText) : (typeof richText === 'string' ? richText : '');
        // Per-block settings (Innstillinger tab). gruppeTittel signals "start a new
        // group with this title" — the renderer uses it to break/merge accordion runs.
        const settingsProps = block.settings?.properties ?? {};
        return {
          contentType: 'artikkelTrekkspill',
          content: { tittel: props.tittel || '', innhold: html },
          settings: { gruppeTittel: (settingsProps.gruppeTittel as string) || '' },
        };
      }
      if (ct === 'artikkelSitat') {
        return { contentType: 'artikkelSitat', content: { sitat: props.sitat || '', kilde: props.kilde || '' } };
      }
      if (ct === 'video') {
        return { contentType: 'video', content: {
          tittel: (props.tittel as string)?.trim() || '',
          videoUrl: (props.videoUrl as string)?.trim() || '',
        } };
      }
      if (ct === 'artikkelCallout') {
        const richText = props.innhold;
        const html = richText?.tag === '#root' ? richTextToHtml(richText) : (typeof richText === 'string' ? richText : '');
        return { contentType: 'artikkelCallout', content: { tittel: props.tittel || '', innhold: html, variant: props.variant || 'info' } };
      }
      if (ct === 'artikkelBildeSeksjon') {
        return { contentType: 'artikkelBildeSeksjon', content: { bilde: mapMedia(props.bilde), bildeAlt: props.bildeAlt || '', bildetekst: props.bildetekst || '' } };
      }
      if (ct === 'artikkelByline') {
        return { contentType: 'artikkelByline', content: {
          navn: props.navn || '',
          stilling: props.stilling || '',
          virksomhet: props.virksomhet || '',
          dato: props.dato || '',
        } };
      }
      if (ct === 'artikkelInnholdFra') {
        return { contentType: 'artikkelInnholdFra', content: {
          virksomhet: props.virksomhet || '',
          dato: props.dato || '',
        } };
      }
      if (ct === 'artikkelKontaktkort') {
        return { contentType: 'artikkelKontaktkort', content: {
          tittel: props.tittel || '',
          navn: props.navn || '',
          stilling: props.stilling || '',
          virksomhet: props.virksomhet || '',
          epost: props.epost || '',
          telefon: props.telefon || '',
        } };
      }
      if (ct === 'artikkelProsessteg') {
        // Nested Block List: props.steg has items, each with content.beskrivelse RichText
        const stegItems = (props.steg as any)?.items || [];
        const steg: ProsessStegItem[] = stegItems.map((item: any) => {
          const itemContent = item.content || item;
          const itemProps = itemContent.properties || itemContent;
          const beskrivelse = itemProps.beskrivelse?.tag === '#root'
            ? richTextToHtml(itemProps.beskrivelse)
            : (typeof itemProps.beskrivelse === 'string' ? itemProps.beskrivelse : '');
          return { tittel: itemProps.tittel || '', beskrivelse };
        });
        return { contentType: 'artikkelProsessteg', content: { tittel: props.tittel || '', steg } };
      }
      if (ct === 'artikkelFremheving') {
        const tekst = props.tekst?.tag === '#root' ? richTextToHtml(props.tekst) : (typeof props.tekst === 'string' ? props.tekst : '');
        // Defaults: visBakgrunn=true (Faktaboks-stil), visAnforselstegn=false
        const visBakgrunn = props.visBakgrunn === false ? false : true;
        const visAnforselstegn = props.visAnforselstegn === true;
        return { contentType: 'artikkelFremheving', content: {
          tittel: props.tittel || '',
          tekst,
          bilde: mapMedia(props.bilde),
          bildeAlt: props.bildeAlt || '',
          visBakgrunn,
          visAnforselstegn,
          kilde: props.kilde || '',
        } };
      }

      // Fallback: treat as tekst block (legacy rich text)
      const richText = props.innhold || value;
      const html = richText?.tag === '#root' ? richTextToHtml(richText) : (typeof richText === 'string' ? richText : '');
      return { contentType: 'tekst', content: { innhold: html } };
    });
  }

  // Fallback for plain rich text (legacy data)
  return mapRichText(value) || [];
}

/**
 * Handle Umbraco rich text which comes as JSON AST: { tag: "#root", elements: [...] }
 * Convert to a single UmbracoBlock with contentType "tekst" containing HTML.
 * Also handles Block List arrays (future use).
 */
function richTextHtml(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'object' && !Array.isArray(value) && (value as any).tag === '#root') {
    return richTextToHtml(value as RichTextNode);
  }
  if (typeof value === 'string') return value;
  return '';
}

function mapVeiledningBlocks(value: unknown): UmbracoBlock[] | undefined {
  const items = (value as any)?.items;
  if (!Array.isArray(items)) return undefined;

  return items.map((block: any) => {
    const content = block.content || block;
    const ct = content.contentType || 'veiledningTekst';
    const props = content.properties || content;

    const richHtml = (raw: unknown): string =>
      (raw as any)?.tag === '#root'
        ? richTextToHtml(raw as RichTextNode)
        : (typeof raw === 'string' ? raw : '');

    if (ct === 'veiledningTekst') {
      return { contentType: 'veiledningTekst', content: { innhold: richHtml(props.innhold) } };
    }
    if (ct === 'veiledningInfo') {
      const trekkspillRaw = (props.trekkspill as any)?.items;
      const trekkspill = Array.isArray(trekkspillRaw)
        ? trekkspillRaw.map((t: any) => {
            const tc = t.content?.properties || t.content || t.properties || t;
            return { tittel: tc.tittel || tc.title || '', innhold: richHtml(tc.innhold || tc.body) };
          })
        : undefined;
      return { contentType: 'veiledningInfo', content: {
        tittel: props.tittel || '',
        innhold: richHtml(props.innhold),
        trekkspill,
        lesMerTittel: props.lesMerTittel || undefined,
        lesMerUrl: props.lesMerUrl || undefined,
      } };
    }
    if (ct === 'veiledningEksempel') {
      return { contentType: 'veiledningEksempel', content: { tittel: props.tittel || '', innhold: richHtml(props.innhold) } };
    }
    if (ct === 'veiledningObs') {
      return { contentType: 'veiledningObs', content: {
        tittel: props.tittel || '',
        tekst: richHtml(props.tekst),
      } };
    }
    if (ct === 'veiledningTrekkspill') {
      return { contentType: 'veiledningTrekkspill', content: { tittel: props.tittel || '', innhold: richHtml(props.innhold) } };
    }

    return { contentType: ct, content: props };
  });
}

function mapRichText(value: unknown): UmbracoBlock[] | undefined {
  if (!value) return undefined;

  // Umbraco RichText JSON: { tag: "#root", elements: [...] }
  if (typeof value === 'object' && !Array.isArray(value) && (value as any).tag === '#root') {
    const html = richTextToHtml(value as RichTextNode);
    if (!html) return undefined;
    return [{ contentType: 'tekst', content: { innhold: html } }];
  }

  // Block List array (if we switch to Block List editor later)
  if (Array.isArray(value)) {
    return value.map((block: any) => ({
      contentType: block.contentType || block.content?.contentType || 'tekst',
      content: block.content || block,
    }));
  }

  // Plain HTML string
  if (typeof value === 'string' && value.trim()) {
    return [{ contentType: 'tekst', content: { innhold: value } }];
  }

  return undefined;
}

function mapAccordionSections(value: unknown): AccordionSection[] {
  const items = Array.isArray(value) ? value : (value as any)?.items;
  if (!Array.isArray(items)) return [];
  return items.map((block: any) => {
    const content = block.content || block;
    const props = content.properties || content;
    return {
      title: (props.title as string) || '',
      body: mapRichText(props.body) || [],
    };
  });
}

function mapTipItems(value: unknown): TipItem[] {
  const items = Array.isArray(value) ? value : (value as any)?.items;
  if (!Array.isArray(items)) return [];
  return items.map((block: any) => {
    const content = block.content || block;
    const props = content.properties || content;
    return {
      tipsTitle: (props.tipsTitle as string) || '',
      tipsTekst: mapRichText(props.tipsTekst) || [],
      tipsBilde: mapMedia(props.tipsBilde),
    };
  });
}

function mapEventItems(value: unknown): EventItem[] {
  const items = Array.isArray(value) ? value : (value as any)?.items;
  if (!Array.isArray(items)) return [];
  return items.map((block: any) => {
    const content = block.content || block;
    const props = content.properties || content;
    return {
      eventTittel: (props.eventTittel as string) || '',
      eventDato: (props.eventDato as string) || undefined,
      eventSted: (props.eventSted as string) || undefined,
      eventUrl: (props.eventUrl as string) || undefined,
    };
  });
}

function mapVeiledningKort(value: unknown): VeiledningKort[] {
  const items = Array.isArray(value) ? value : (value as any)?.items;
  if (!Array.isArray(items)) return [];
  return items.map((block: any) => {
    const content = block.content || block;
    const props = content.properties || content;
    return {
      tittel: (props.tittel as string) || '',
      beskrivelse: (props.beskrivelse as string) || undefined,
      lenkeId: pickerId(props.lenke),
      url: (props.url as string) || undefined,
      ikon: (props.ikon as string) || undefined,
    };
  });
}

function mapMedia(value: unknown): UmbracoMedia | undefined {
  if (!value) return undefined;
  if (Array.isArray(value) && value.length > 0) {
    const media = value[0];
    return {
      id: media.id || '',
      url: media.url || media.mediaUrl || '',
      alternativeText: media.altText || media.name || '',
      width: media.width,
      height: media.height,
      focalPoint: media.focalPoint,
    };
  }
  if (typeof value === 'object' && value !== null) {
    const media = value as any;
    return {
      id: media.id || '',
      url: media.url || media.mediaUrl || '',
      alternativeText: media.altText || media.name || '',
      width: media.width,
      height: media.height,
    };
  }
  return undefined;
}

function pickerId(value: unknown): string | undefined {
  if (!value) return undefined;
  const item = Array.isArray(value) ? value[0] : value;
  return (item as any)?.id || undefined;
}

function pickerIds(value: unknown): string[] {
  if (!value) return [];
  const arr = Array.isArray(value) ? value : [value];
  return arr.map((item: any) => item?.id).filter((id): id is string => !!id);
}

function mapForsideSeksjoner(value: unknown): ForsideSeksjon[] | undefined {
  const items = (value as any)?.items;
  if (!Array.isArray(items)) return undefined;

  return items.map((block: any): ForsideSeksjon => {
    const content = block.content || block;
    const props = content.properties || {};
    // overskrift is plain text on most modules, but rich text on the hero (can be highlighted).
    const overskrift = props.overskrift as any;
    // sandkasse tekst is now plain text; handle older rich text values until they are re-saved.
    const tekst = props.tekst as any;
    return {
      contentType: content.contentType,
      id: content.id || '',
      overskrift: typeof overskrift === 'string' ? (overskrift || undefined) : undefined,
      overskriftHtml: overskrift?.tag === '#root' ? richTextToHtml(overskrift) : undefined,
      komIGangTekst: (props.komIGangTekst as string) || undefined,
      label: (props.label as string) || undefined,
      tittel: (props.tittel as string) || undefined,
      ingress: (props.ingress as string) || undefined,
      lenketekst: (props.lenketekst as string) || undefined,
      lenkeUrl: (props.lenkeUrl as string) || undefined,
      illustrasjon: mapMedia(props.illustrasjon),
      tekst: typeof tekst === 'string' ? (tekst || undefined) : (tekst?.tag === '#root' ? richTextToHtml(tekst) : undefined),
      arrangementId: pickerId(props.arrangement),
      veiledningId: pickerId(props.veiledning),
      fremhevetArtikkelId: pickerId(props.fremhevetArtikkel),
      forstaLenkeIds: mapForstaLenker(props.lenker),
      kort: mapForsideKort(props.kort),
      kortTag: (props.kortTag as string) || undefined,
    };
  });
}

// Reads the nested block list (forsideForstaLenke) under the "Forstå regelverket" module.
// Each item has a content picker (lenke) to veiledning/artikkel.
function mapForstaLenker(value: unknown): string[] | undefined {
  const items = (value as any)?.items;
  if (!Array.isArray(items) || items.length === 0) return undefined;
  return items
    .map((block: any) => pickerId((block.content || block).properties?.lenke))
    .filter((id: string | undefined): id is string => !!id);
}

// Reads the nested block list (forsideArtikkelKort/forsideEksempelKort) under a forside module.
// Each card has a content picker (artikkel or eksempel) + optional ingress override.
function mapForsideKort(value: unknown): ForsideKort[] | undefined {
  const items = (value as any)?.items;
  if (!Array.isArray(items) || items.length === 0) return undefined;

  return items
    .map((block: any): ForsideKort => {
      const content = block.content || block;
      const props = content.properties || {};
      // Article cards use "artikkel", example cards use "eksempel".
      const id = pickerId(props.artikkel) ?? pickerId(props.eksempel);
      return {
        id,
        ingress: (props.ingress as string) || undefined,
        bilde: mapMedia(props.bilde),
      };
    })
    .filter((k: ForsideKort) => !!k.id);
}

function mapEksemplerSeksjoner(value: unknown): EksemplerSeksjon[] | undefined {
  const items = (value as any)?.items;
  if (!Array.isArray(items)) return undefined;

  return items.map((block: any) => {
    const content = block.content || block;
    const ct = content.contentType;
    const props = content.properties || {};
    const id = content.id || '';

    if (ct === 'eksempelFeatured') {
      return { contentType: ct, id, eksempelId: pickerId(props.eksempel), ingress: (props.ingress as string) || undefined };
    }
    if (ct === 'eksempelGruppe') {
      // Per-card colour (fargeN) is a planned editorial field, not in the CMS yet.
      const refs = [1, 2, 3, 4, 5, 6]
        .map((n) => ({ id: pickerId(props[`eksempel${n}`]), farge: props[`farge${n}`] }))
        .filter((r): r is { id: string; farge: unknown } => !!r.id);
      const normaliserFarge = (f: unknown): 'dark' | 'light' | undefined =>
        f === 'lys' || f === 'light' ? 'light' : f === 'mork' || f === 'dark' ? 'dark' : undefined;
      return {
        contentType: ct,
        id,
        tittel: props.tittel || undefined,
        antallKolonner: Number(props.antallKolonner) || 3,
        eksempelIds: refs.map((r) => r.id),
        kortTag: (props.kortTag as string) || undefined,
        kortFarger: refs.map((r) => normaliserFarge(r.farge)),
      };
    }
    if (ct === 'eksempelRelatert') {
      // Per-card tag (relatertTagN) is a planned editorial field, not in the CMS yet.
      const refs = [1, 2, 3]
        .map((n) => ({ id: pickerId(props[`relatert${n}`]), tag: props[`relatertTag${n}`] }))
        .filter((r): r is { id: string; tag: unknown } => !!r.id);
      return {
        contentType: ct,
        id,
        tittel: props.tittel || undefined,
        relatertIds: refs.map((r) => r.id),
        relatertTags: refs.map((r) => (typeof r.tag === 'string' && r.tag ? r.tag : undefined)),
      };
    }
    if (ct === 'eksempelKontakt') {
      return {
        contentType: ct,
        id,
        tittel: props.tittel || '',
        navn: props.navn || undefined,
        epost: props.epost || undefined,
        stilling: props.stilling || undefined,
      };
    }
    return { contentType: ct, id };
  });
}

function mapArtiklerSeksjoner(value: unknown): ArtiklerSeksjon[] | undefined {
  const items = (value as any)?.items;
  if (!Array.isArray(items)) return undefined;

  return items.map((block: any): ArtiklerSeksjon => {
    const content = block.content || block;
    const ct = content.contentType;
    const props = content.properties || {};
    const id = content.id || '';

    if (ct === 'artikkelFeatured') {
      return { contentType: ct, id, artikkelId: pickerId(props.artikkel), ingress: (props.ingress as string) || undefined, bilde: mapMedia(props.bilde) };
    }
    if (ct === 'artikkelGruppe') {
      const refs = [1, 2, 3, 4, 5, 6].map((n) => pickerId(props[`artikkel${n}`])).filter((x): x is string => !!x);
      return {
        contentType: ct,
        id,
        tittel: (props.tittel as string) || undefined,
        antallKolonner: Number(props.antallKolonner) || 3,
        artikkelIds: refs,
      };
    }
    if (ct === 'artikkelRelatert') {
      const refs = [1, 2, 3]
        .map((n) => ({ id: pickerId(props[`relatert${n}`]), tag: props[`relatertTag${n}`] }))
        .filter((r): r is { id: string; tag: unknown } => !!r.id);
      return {
        contentType: ct,
        id,
        tittel: (props.tittel as string) || undefined,
        relatertIds: refs.map((r) => r.id),
        relatertTags: refs.map((r) => (typeof r.tag === 'string' && r.tag ? r.tag : undefined)),
      };
    }
    return { contentType: ct, id };
  });
}

function mapFeaturedHendelse(value: unknown): Kalenderhendelse | null {
  if (!value) return null;
  const item = value as any;
  const node = Array.isArray(item) ? item[0] : item;
  if (!node) return null;
  const p = node.properties || {};
  return {
    id: node.id || '',
    documentId: node.id || '',
    tittel: p.tittel || node.name || '',
    slug: p.slug || '',
    type: p.type || undefined,
    ingress: p.ingress || '',
    detaljertBeskrivelse: undefined,
    startDato: p.startDato || '',
    sluttDato: p.sluttDato || undefined,
    tid: p.tid || undefined,
    sted: p.sted || undefined,
    arrangor: p.arrangor || undefined,
    lenke: p.lenke || undefined,
    pris: p.pris || undefined,
    digdirLenke: p.digdirLenke?.trim() || undefined,
    createdAt: node.createDate || '',
    updatedAt: node.updateDate || '',
    publishedAt: node.createDate || '',
    locale: 'nb-NO',
    erNynorsk: p.erNynorsk === true,
  };
}

function parseJsonArray(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Standard widths for delivery resizing (ImageSharp width param). The original
// in the CMS is untouched; we fetch a downscaled webp per context. The numbers cover
// retina (2x) at a typical display size. Adjust here, in one place.
export const MEDIA_WIDTH = {
  hero: 1600, // large top figure, wide desktop + retina
  content: 1200, // image in the article column
  card: 800, // card/list image
} as const;

// Adds ImageSharp resizing when a width is given. Umbraco then renders a
// downscaled webp on demand and caches it. SVG/GIF are skipped (vector/animation
// must not be rasterised). Without a width the URL is returned untouched (e.g. og:image).
function withImageParams(url: string, width?: number): string {
  if (!width) return url;
  if (/\.(svg|gif)(\?|$)/i.test(url)) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}width=${width}&format=webp&quality=80`;
}

// Umbraco media URLs (/media/...) stay relative, so the browser fetches them from the
// portal address, and the frontend's /media route fetches them from the CMS (#962).
// Already absolute (http) and other URLs pass through. With a width delivery
// resizing is added.
export function toMediaUrl(url?: string, width?: number): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http') || url.startsWith('/media')) return withImageParams(url, width);
  return url;
}

// Full media URL for a media object. Optimises to the content width by default
// so a new image is never served at full size by accident; pass
// MEDIA_WIDTH.hero / .card (or your own width) for other contexts.
export function getMediaUrl(media?: UmbracoMedia, width: number = MEDIA_WIDTH.content): string | undefined {
  return toMediaUrl(media?.url, width);
}

// Candidate widths for card images. The browser chooses itself based on sizes and
// screen density, rather than us guessing a single width that fits all.
export const CARD_SRCSET_WIDTHS = [400, 600, 800, 1200] as const;

export interface CardImage {
  src: string;
  srcset?: string;
  sizes?: string;
  width?: number;
  height?: number;
}

/**
 * Image attributes for a CMS media item in a card context.
 *
 * Returns undefined when the media has no URL. That is not a theoretical case:
 * the Delivery API sends picker objects that EXIST but have empty properties, so
 * the pattern `media && <img src={getMediaUrl(media)}>` slips past the guard and
 * renders src="". Check the result of this instead of checking the media.
 *
 * SVG and GIF get no srcset. ImageSharp does not rasterise vectors and skips
 * them in withImageParams, so all the candidates would have pointed to the same file.
 *
 * width/height are the original's dimensions from the CMS. The browser only uses them
 * as an aspect ratio when CSS controls the actual size, so they do not need to match
 * the delivered width.
 */
/**
 * The image a link card should show, in order of priority:
 *   1. override on the card itself, which only applies to that one placement
 *   2. the node's lenkekortbilde
 *   3. the node's main image
 * No match gives undefined, and then Standardbilde fills the box.
 *
 * The SEO image is deliberately not included. It is for share previews, not
 * content, and it leaking in here is exactly the bug in #738.
 */
/**
 * The date to show for a piece of content, and the one sorting should use.
 *
 * The order is the editor's override, then the byline date where the article has
 * a byline block, then the date the content was created (see publishedAt in
 * mapItem). Gathered here rather than spread out, as velgKortbilde did for
 * images, so cards, article pages and sorting cannot end up showing three
 * different dates for the same page.
 *
 * An empty string counts as not set. Both publisertDato and the byline date are mapped
 * to '' when the field is empty in Umbraco, so a plain ?? chain would pick empty.
 */
export function velgPublisertDato(
  node?: {
    publisertDato?: string;
    publishedAt?: string;
    innhold?: Array<{ contentType: string; content?: { dato?: string } }>;
  } | null,
): string | undefined {
  const byline = node?.innhold?.find((b) => b.contentType === 'artikkelByline');
  return satt(node?.publisertDato) ?? satt(byline?.content?.dato) ?? satt(node?.publishedAt);
}

/** Newest first. Content without a date ends up last, regardless of sort direction. */
export function sammenlignPublisertDato(
  a: Parameters<typeof velgPublisertDato>[0],
  b: Parameters<typeof velgPublisertDato>[0],
): number {
  const ta = tid(velgPublisertDato(a));
  const tb = tid(velgPublisertDato(b));
  return tb - ta;
}

function satt(verdi?: string): string | undefined {
  const trimmet = verdi?.trim();
  return trimmet ? trimmet : undefined;
}

function tid(iso?: string): number {
  if (!iso) return Number.NEGATIVE_INFINITY;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

export function velgKortbilde(
  node?: { lenkekortBilde?: UmbracoMedia; artikkelBilde?: UmbracoMedia } | null,
  overstyring?: UmbracoMedia,
): CardImage | undefined {
  return (
    getCardImage(overstyring) ??
    getCardImage(node?.lenkekortBilde) ??
    getCardImage(node?.artikkelBilde)
  );
}

export function getCardImage(media?: UmbracoMedia): CardImage | undefined {
  const src = getMediaUrl(media, MEDIA_WIDTH.card);
  if (!src) return undefined;

  const isVector = /\.(svg|gif)(\?|$)/i.test(media?.url ?? '');
  const srcset = isVector
    ? undefined
    : CARD_SRCSET_WIDTHS.map((w) => `${toMediaUrl(media?.url, w)} ${w}w`).join(', ');

  return {
    src,
    srcset,
    // Full width on mobile. Above 768px the cards sit in a grid inside a
    // column of at most 1050px, so two columns are about 510px and three about 330px.
    sizes: srcset ? '(max-width: 767px) 100vw, 520px' : undefined,
    width: media?.width,
    height: media?.height,
  };
}

/**
 * Normalise the bakgrunn value from the CMS to a key.
 * Dropdown gives a string ("accent"); ColorPicker with labels gives { label, value }.
 */
export function bakgrunnKey(raw: any): string | undefined {
  if (raw == null) return undefined;
  if (typeof raw === 'string') return raw || undefined;
  return (raw.label as string) || (raw.value as string) || undefined;
}

/**
 * Editorial background colour for the article header -> DS surface CSS variable.
 * Three choices: accent (default), brand1, brand2. Robust for label ("Accent"/"Brand 1"),
 * key ("accent") and hex ("e9c0c8"). Unknown/empty -> accent.
 */
export function bakgrunnSurface(bakgrunn?: string): string {
  switch ((bakgrunn || '').toLowerCase().replace(/[\s#]/g, '')) {
    case 'brand1':
    case 'dfc2d4':
      return 'var(--ds-color-brand1-surface-active)';
    case 'brand2':
    case 'e2d8d2':
      return 'var(--ds-color-brand2-surface-hover)';
    case 'accent':
    case 'e9c0c8':
    default:
      return 'var(--ds-color-accent-surface-active)';
  }
}

/**
 * Extract plain text from UmbracoBlock[] (useful for excerpts and SEO).
 * Strips HTML tags from the tekst block's innhold.
 */
export function getPlainText(blocks?: UmbracoBlock[], maxLength?: number): string {
  if (!blocks || blocks.length === 0) return '';
  // Read text from any block that carries body text. The PR maps side/eksempel
  // bodies via 'artikkelTekst' (content.innhold); veiledning uses the same shape;
  // legacy data used contentType 'tekst' (content.tekst or content.innhold).
  // Stay generic so excerpts/SEO never silently return ''.
  const html = blocks
    .map(b => (b.content?.innhold as string) ?? (b.content?.tekst as string) ?? '')
    .filter(Boolean)
    .join(' ');
  // Strip HTML tags
  const text = html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  if (maxLength && text.length > maxLength) {
    return text.slice(0, maxLength).replace(/\s+\S*$/, '') + '…';
  }
  return text;
}


// ── Artikkel API functions ──────────────────────────────────────

export async function getArtikler(limit?: number, options: FetchOptions = {}) {
  return fetchCollection<Artikkel>('artikkel', {
    ...options,
    sort: 'updateDate:desc',
    take: limit,
  });
}

export async function getArtikkel(slug: string, options: FetchOptions = {}) {
  const item = await fetchBySlug<Artikkel>('artikkel', slug, options);
  if (item) await enrichBlocksInternalLinks(item.innhold, options);
  return item;
}

export async function getStegartikkel(slug: string, options: FetchOptions = {}) {
  const item = await fetchBySlug<Stegartikkel>('stegartikkel', slug, options);
  if (item) await enrichBlocksInternalLinks(item.innhold, options);
  return item;
}

export async function getStegartiklerForSteg(stegSlug: string, options: FetchOptions = {}) {
  const result = await fetchCollection<Stegartikkel>('stegartikkel', { ...options, take: 100 });
  return result.data;
}

// ── Kalender API functions ──────────────────────────────────────

export async function getKalender(options: FetchOptions = {}): Promise<Kalender | null> {
  const result = await fetchCollection<Kalender>('kalender', { ...options, take: 1 });
  return result.data[0] || null;
}

/**
 * All events, with the details of those that link to digdir.no filled in from there, unless
 * `digdirDetails` is false. `digdirDegraded` is true when digdir.no failed, and the page should
 * then be cached only briefly, with DEGRADED_CACHE_CONTROL.
 */
export async function getKalenderhendelser(
  { digdirDetails = true, ...options }: FetchOptions & { digdirDetails?: boolean } = {},
) {
  const result = await fetchCollection<Kalenderhendelse>('kalenderhendelse', {
    ...options,
    take: 100,
  });
  if (!digdirDetails) return { ...result, digdirDegraded: false };
  const { events, degraded } = await withDigdirDetails(result.data);
  return { ...result, data: events, digdirDegraded: degraded };
}

// ── Side (Page) API functions ───────────────────────────────────

export async function getSider(options: FetchOptions = {}) {
  return fetchCollection<Side>('side', options);
}

export async function getSide(slug: string, options: FetchOptions = {}) {
  const item = await fetchBySlug<Side>('side', slug, options);
  if (item) await enrichBlocksInternalLinks(item.innhold, options);
  return item;
}

// ── Eksempel API functions ──────────────────────────────────────

export async function getEksemplerOversikt(options: FetchOptions = {}): Promise<EksemplerOversikt | null> {
  const result = await fetchCollection<EksemplerOversikt>('eksempler', { ...options, take: 1 });
  return result.data[0] || null;
}

export async function getArtiklerOversikt(options: FetchOptions = {}): Promise<ArtiklerOversikt | null> {
  const result = await fetchCollection<ArtiklerOversikt>('artikler', { ...options, take: 1 });
  return result.data[0] || null;
}

export async function getEksempler(options: FetchOptions = {}) {
  return fetchCollection<Eksempel>('eksempel', {
    skip: 0,
    take: 50,
    sort: 'updateDate:desc',
    ...options,
  });
}

export async function getEksempel(slug: string, options: FetchOptions = {}) {
  const item = await fetchBySlug<Eksempel>('eksempel', slug, options);
  if (item) await enrichBlocksInternalLinks(item.innhold, options);
  return item;
}

// ── Forside (Frontpage) API functions ───────────────────────────

export async function getForside(options: FetchOptions = {}): Promise<Forside | null> {
  const result = await fetchCollection<Forside>('forside', { ...options, take: 1 });
  return result.data[0] || null;
}

export async function getGlobaleInnstillinger(options: FetchOptions = {}): Promise<GlobaleInnstillinger | null> {
  const result = await fetchCollection<GlobaleInnstillinger>('globaleInnstillinger', { ...options, take: 1 });
  const gi = result.data[0] || null;
  // The cookie banner and footer can have internal rich text links. They are rendered as
  // placeholders (href="#" + data-internal-link-id) and must be resolved here, as
  // article content does, otherwise the link just points to "#".
  if (gi) await enrichRteInternalLinks(gi, options);
  return gi;
}

// ── Veiledning Guide/Step API functions ─────────────────────────

export async function getVeiledningGuider(options: FetchOptions = {}) {
  return fetchCollection<VeiledningGuide>('veiledningGuide', options);
}

export async function getVeiledningGuide(slug: string, options: FetchOptions = {}) {
  return fetchBySlug<VeiledningGuide>('veiledningGuide', slug, options);
}

/**
 * The title of part `part` (1-based) of a guide: its line in the editor's
 * stegGruppeTittler, or "Steg n" when that line is missing or empty.
 */
export function partTitle(guide: Pick<VeiledningGuide, 'stegGruppeTittler'>, part: number): string {
  const titles = (guide.stegGruppeTittler || '').split('\n').map((line) => line.trim());
  return titles[part - 1] || `Steg ${part}`;
}

/** A guide's steps in the order the site shows them: by steg, then understeg. */
export function sortSteps(steps: VeiledningSteg[]): VeiledningSteg[] {
  return [...steps].sort((a, b) => a.steg !== b.steg ? a.steg - b.steg : a.understeg - b.understeg);
}

export async function getVeiledningSteg(guideSlug: string, options: FetchOptions = {}) {
  const result = await fetchCollection<VeiledningSteg>('veiledningSteg', { ...options, take: 100 });
  const steps = sortSteps(result.data.filter(s => s.guideSlug === guideSlug));
  // Share a cache across all steps in the guide — internal targets repeat across
  // step bodies and we only want one Delivery API round-trip per target.
  const cache = new Map<string, string>();
  await Promise.all(steps.map(s => enrichBlocksInternalLinks(s.innholdBlokker, options, cache)));
  return steps;
}

export async function getVeiledningStegBySlug(guideSlug: string, stepSlug: string, options: FetchOptions = {}) {
  const steps = await getVeiledningSteg(guideSlug, options);
  return steps.find(s => s.slug === stepSlug) || null;
}

export async function getEnkleVeiledninger(options: FetchOptions = {}) {
  return fetchCollection<EnkelVeiledning>('enkelVeiledning', options);
}

export async function getEnkelVeiledning(slug: string, options: FetchOptions = {}) {
  const item = await fetchBySlug<EnkelVeiledning>('enkelVeiledning', slug, options);
  if (item) await enrichBlocksInternalLinks(item.innhold, options);
  return item;
}

export async function getOmOssSeksjoner(options: FetchOptions = {}) {
  return fetchCollection<OmOssSeksjon>('omOssSeksjon', {
    ...options,
    sort: 'sortOrder:asc',
  });
}

export async function getOmOss(options: FetchOptions = {}): Promise<OmOss | null> {
  const result = await fetchCollection<OmOss>('omOss', { ...options, take: 1 });
  return result.data[0] || null;
}

// ── Sandkasse API functions ──────────────────────────────────────

export async function getSandkasse(options: FetchOptions = {}): Promise<Sandkasse | null> {
  const item = (await fetchCollection<Sandkasse>('sandkasse', { ...options, take: 1 })).data[0] || null;
  if (item) await enrichBlocksInternalLinks(item.innhold, options);
  return item;
}

// ── Veiledning Oversikt API functions ────────────────────────────

/**
 * Fetches the Veiledning overview content. Prefers the new flat structure (fields on
 * the 'veiledninger' container itself); falls back to legacy standalone 'veiledningOversikt'
 * during the migration window.
 */
export async function getVeiledningOversikt(options: FetchOptions = {}): Promise<VeiledningOversikt | null> {
  const result = await fetchCollection<VeiledningOversikt>('veiledninger', { ...options, take: 1 });
  return result.data[0] || null;
}

// ── Search API ──────────────────────────────────────────────────

export interface SearchResult {
  id: string;
  tittel: string;
  slug: string;
  contentType: string;
  excerpt: string;
  publishedAt: string;
}

export async function searchContent(query: string, options: FetchOptions = {}): Promise<CompatResponse<SearchResult>> {
  if (!query.trim()) {
    return { data: [], meta: { pagination: { page: 1, pageSize: 0, pageCount: 0, total: 0 } } };
  }

  const headers: HeadersInit = { 'Accept': 'application/json' };
  if (options.preview && API_KEY) {
    headers['Api-Key'] = API_KEY;
    // The Umbraco Delivery API only delivers drafts with the Preview header (not the ?preview query).
    headers['Preview'] = 'true';
  }

  const params = new URLSearchParams();
  params.set('search', query);
  params.set('take', '50');
  if (options.preview) {
    params.set('preview', 'true');
  }

  const url = `${API_BASE}?${params.toString()}`;

  try {
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`Umbraco search error: ${res.status} ${res.statusText}`);
    }

    const data: UmbracoResponse<SearchResult> = await res.json();

    const results: SearchResult[] = data.items
      .filter(item => ['artikkel', 'eksempel', 'veiledningGuide', 'veiledningSteg', 'side', 'faq'].includes(item.contentType))
      .map(item => {
        const props = item.properties;
        const tittel = (props.tittel as string) || (props.sporsmal as string) || item.name;
        const slug = (props.slug as string) || '';

        // Build excerpt from available text content
        let excerpt = '';
        if (props.innhold || props.beskrivelse || props.svar) {
          const blocks = mapRichText(props.innhold || props.beskrivelse || props.svar);
          excerpt = getPlainText(blocks, 200);
        }

        return {
          id: item.id,
          tittel,
          slug,
          contentType: item.contentType,
          excerpt,
          // Same source as in mapItem, so a search hit shows the same date
          // as the page it points to.
          publishedAt: item.createDate,
        };
      });

    return {
      data: results,
      meta: {
        pagination: {
          page: 1,
          pageSize: results.length,
          pageCount: 1,
          total: results.length,
        },
      },
    };
  } catch (error) {
    console.error('Search failed, falling back to client-side filtering:', error);

    // Fallback: fetch all content types and filter client-side
    const allResults: SearchResult[] = [];
    const lowerQuery = query.toLowerCase();

    try {
      const [artikler, eksempler, guides] = await Promise.all([
        fetchCollection<Artikkel>('artikkel', { take: 100 }),
        fetchCollection<Eksempel>('eksempel', { take: 100 }),
        fetchCollection<VeiledningGuide>('veiledningGuide', { take: 100 }),
      ]);

      for (const a of artikler.data) {
        if (a.tittel.toLowerCase().includes(lowerQuery) || getPlainText(a.innhold, 500).toLowerCase().includes(lowerQuery)) {
          allResults.push({ id: a.id, tittel: a.tittel, slug: a.slug, contentType: 'artikkel', excerpt: getPlainText(a.innhold, 200), publishedAt: a.publishedAt });
        }
      }
      for (const e of eksempler.data) {
        const eksempelIngress = e.ingress || '';
        if (e.tittel.toLowerCase().includes(lowerQuery) || eksempelIngress.toLowerCase().includes(lowerQuery) || getPlainText(e.innhold, 500).toLowerCase().includes(lowerQuery)) {
          allResults.push({ id: e.id, tittel: e.tittel, slug: e.slug, contentType: 'eksempel', excerpt: eksempelIngress || getPlainText(e.innhold, 200), publishedAt: e.publishedAt });
        }
      }
      for (const g of guides.data) {
        const guideBody = getPlainText(g.innholdBlokker, 500);
        const guideIngress = g.ingress || '';
        if (g.tittel.toLowerCase().includes(lowerQuery) || guideIngress.toLowerCase().includes(lowerQuery) || guideBody.toLowerCase().includes(lowerQuery)) {
          allResults.push({ id: g.id, tittel: g.tittel, slug: g.slug, contentType: 'veiledningGuide', excerpt: guideIngress || getPlainText(g.innholdBlokker, 200), publishedAt: g.publishedAt });
        }
      }
    } catch { /* return empty if fallback also fails */ }

    return {
      data: allResults,
      meta: { pagination: { page: 1, pageSize: allResults.length, pageCount: 1, total: allResults.length } },
    };
  }
}

