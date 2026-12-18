import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { guidanceDataset, getGuidanceRows } from './open-data-guidance';
import { fileResponse } from './open-data';

// A fake Umbraco Delivery API behind fetch. The real code in umbraco.ts runs
// against it, and the blocks are rendered with the real Astro components.
interface FakeNode {
  id: string;
  contentType: string;
  properties: Record<string, unknown>;
  parentIds?: string[];
  createDate?: string;
  updateDate?: string;
}

let nodes: FakeNode[] = [];
let calls: URL[] = [];
// '/item/<id>' or 'ancestors:<id>' that answer with this status.
let failures = new Map<string, number>();
let reportedTotal: number | undefined;
// Pages after the first start this many items earlier, as when an item is published during the read.
let laterPagesShift = 0;

function fakeDeliveryApi(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input));
  calls.push(url);
  const ancestorsOf = url.searchParams.get('fetch')?.replace(/^ancestors:/, '');
  const itemId = url.pathname.match(/\/item\/([^/]+)$/)?.[1];
  const failure = failures.get(itemId ? `/item/${itemId}` : `ancestors:${ancestorsOf}`);
  if (failure) return Promise.resolve(new Response('error', { status: failure }));
  if (ancestorsOf) return json(listOf(ancestorNodes(ancestorsOf)));
  if (itemId) return itemResponse(itemId);
  const type = url.searchParams.getAll('filter').find((f) => f.startsWith('contentType:'))?.slice('contentType:'.length);
  return json(pageOf(nodes.filter((n) => n.contentType === type), url));
}

function ancestorNodes(id: string): FakeNode[] {
  const node = nodes.find((n) => n.id === id);
  return (node?.parentIds ?? []).map((parentId) => nodes.find((n) => n.id === parentId)!);
}

function itemResponse(id: string): Promise<Response> {
  const node = nodes.find((n) => n.id === id);
  return node ? json(raw(node)) : Promise.resolve(new Response('not found', { status: 404 }));
}

function pageOf(matching: FakeNode[], url: URL) {
  const skip = Number(url.searchParams.get('skip') ?? 0);
  const take = Number(url.searchParams.get('take') ?? 10);
  const start = skip > 0 ? skip - laterPagesShift : skip;
  return { total: reportedTotal ?? matching.length, items: matching.slice(start, start + take).map(raw) };
}

function listOf(list: FakeNode[]) {
  return { total: list.length, items: list.map(raw) };
}

function raw(node: FakeNode) {
  return {
    id: node.id,
    name: String(node.properties.tittel ?? node.id),
    contentType: node.contentType,
    createDate: node.createDate ?? '2026-01-02T03:04:05Z',
    updateDate: node.updateDate ?? '2026-02-03T04:05:06Z',
    route: { path: '/', startItem: { id: 'root', path: '/' } },
    properties: node.properties,
    cultures: {},
  };
}

function json(body: unknown): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }));
}

function stepCollectionCalls(): number {
  return calls.filter((url) => url.searchParams.getAll('filter').includes('contentType:veiledningSteg')).length;
}

// Content builders. Raw block shapes are the Delivery API's.
const root: FakeNode = { id: 'root', contentType: 'veiledninger', properties: {} };

function blocks(...items: [string, Record<string, unknown>][]) {
  return { items: items.map(([contentType, properties]) => ({ content: { contentType, properties } })) };
}

function textBlocks(html: string) {
  return blocks(['veiledningTekst', { innhold: html }]);
}

function articleText(html: string) {
  return blocks(['artikkelTekst', { innhold: html }]);
}

function guide(id: string, tittel: string, slug: string, extra: Record<string, unknown> = {}): FakeNode {
  return { id, contentType: 'veiledningGuide', properties: { tittel, slug, stegGruppeTittler: '', ...extra }, parentIds: ['root'] };
}

function step(id: string, guideNode: FakeNode, steg: number, understeg: number, extra: Record<string, unknown> = {}): FakeNode {
  return {
    id,
    contentType: 'veiledningSteg',
    properties: {
      tittel: `Steg ${id}`,
      slug: `steg-${id}`,
      guideSlug: guideNode.properties.slug,
      steg,
      understeg,
      innholdBlokker: textBlocks(`<p>Tekst ${id}</p>`),
      ...extra,
    },
    parentIds: ['root', guideNode.id],
  };
}

function stepArticle(id: string, tittel: string, parents: string[], extra: Record<string, unknown> = {}): FakeNode {
  return {
    id,
    contentType: 'stegartikkel',
    properties: { tittel, slug: `artikkel-${id}`, innhold: { items: [] }, ...extra },
    parentIds: parents,
  };
}

function singlePage(id: string, tittel: string, extra: Record<string, unknown> = {}): FakeNode {
  return {
    id,
    contentType: 'enkelVeiledning',
    properties: { tittel, slug: `enkel-${id}`, ingress: `Ingress ${id}`, innhold: articleText('<h2>Om</h2><p>Hei</p>'), ...extra },
    parentIds: ['root'],
  };
}

function linkTo(id: string, text: string): string {
  return `<p><a href="#" data-internal-link-id="${id}" data-internal-link-type="document">${text}</a></p>`;
}

async function rowById(id: string) {
  return (await getGuidanceRows()).find((row) => row.id === id)!;
}

beforeEach(() => {
  nodes = [];
  calls = [];
  failures = new Map();
  reportedTotal = undefined;
  laterPagesShift = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(fakeDeliveryApi as typeof fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('guidance rows', () => {
  test('orders guides by title, each overview before its steps, steps by part then step, each step article after its step, single pages last', async () => {
    const b = guide('gb', 'B-veiledning', 'b');
    const a = guide('ga', 'A-veiledning', 'a');
    nodes = [
      root, b, a,
      step('a3', a, 2, 1), step('a2', a, 1, 2), step('a1', a, 1, 1),
      step('b1', b, 1, 1),
      stepArticle('x', 'Artikkel', ['root', 'ga', 'a2']),
      singlePage('e2', 'Zeta'), singlePage('e1', 'Alfa'),
    ];

    const rows = await getGuidanceRows();

    expect(rows.map((r) => r.id)).toEqual(['ga', 'a1', 'a2', 'x', 'a3', 'gb', 'b1', 'e1', 'e2']);
    expect(rows.map((r) => r.type)).toEqual(['veiledning', 'steg', 'steg', 'stegartikkel', 'steg', 'veiledning', 'steg', 'enkel', 'enkel']);
  });

  test('a guide overview links to its first step, and the first step does not link back, as on the site', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1), step('a2', a, 1, 2)];

    const [overview, first] = await getGuidanceRows();

    expect(overview).toMatchObject({
      url: 'https://ki.norge.no/veiledning/a',
      veiledning: 'A',
      del_nr: null,
      del: '',
      steg_nr: null,
      forrige: '',
      neste: 'https://ki.norge.no/veiledning/a/steg-a1',
    });
    expect(first.forrige).toBe('');
  });

  test('a guide overview has its text with the accordions after it, as the overview page shows them', async () => {
    nodes = [root, guide('ga', 'A', 'a', {
      ingress: 'Om veiledningen',
      innholdBlokker: blocks(
        ['veiledningTrekkspill', { tittel: 'Ofte spurt', innhold: '<p>Svar</p>' }],
        ['veiledningTekst', { innhold: '<p>Innledning</p>' }],
      ),
    })];

    const overview = await rowById('ga');

    expect(overview).toMatchObject({ ingress: 'Om veiledningen', tekst: 'Innledning\n\n**Ofte spurt**\n\nSvar' });
  });

  test('a step links to its neighbours, and neste is empty on the last step', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1), step('a2', a, 1, 2), step('a3', a, 2, 1)];

    const [, first, middle, last] = await getGuidanceRows();

    expect(first).toMatchObject({ forrige: '', neste: 'https://ki.norge.no/veiledning/a/steg-a2' });
    expect(middle).toMatchObject({
      url: 'https://ki.norge.no/veiledning/a/steg-a2',
      forrige: 'https://ki.norge.no/veiledning/a/steg-a1',
      neste: 'https://ki.norge.no/veiledning/a/steg-a3',
    });
    expect(last).toMatchObject({ forrige: 'https://ki.norge.no/veiledning/a/steg-a2', neste: '' });
  });

  test('a step gets the part title from the guide, and "Steg n" when the guide has none for it', async () => {
    const a = guide('ga', 'A', 'a', { stegGruppeTittler: 'Forberede' });
    nodes = [root, a, step('a1', a, 1, 2), step('a2', a, 2, 1)];

    const [, first, second] = await getGuidanceRows();

    expect(first).toMatchObject({ veiledning: 'A', del_nr: 1, del: 'Forberede', steg_nr: 2 });
    expect(second).toMatchObject({ del_nr: 2, del: 'Steg 2', steg_nr: 1 });
  });

  test('a step article takes its place from the step above it in the Umbraco tree', async () => {
    const a = guide('ga', 'A', 'a', { stegGruppeTittler: 'Forberede' });
    nodes = [root, a, step('a1', a, 1, 3), stepArticle('x', 'Artikkel', ['root', 'ga', 'a1'])];

    expect(await rowById('x')).toMatchObject({
      url: 'https://ki.norge.no/veiledning/a/steg-a1/artikkel-x',
      veiledning: 'A',
      del_nr: 1,
      del: 'Forberede',
      steg_nr: 3,
      forrige: '',
      neste: '',
    });
  });

  test('leaves out a step article that is not under a step', async () => {
    nodes = [root, stepArticle('x', 'Løs', ['root'])];

    expect(await getGuidanceRows()).toEqual([]);
  });

  test('sprak is nn when the page is marked nynorsk, else nb', async () => {
    nodes = [root, singlePage('e1', 'Bokmål'), singlePage('e2', 'Nynorsk', { erNynorsk: true })];

    const rows = await getGuidanceRows();

    expect(rows.map((r) => [r.tittel, r.sprak])).toEqual([['Bokmål', 'nb'], ['Nynorsk', 'nn']]);
  });

  test('a page without text is kept, with empty tekst', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1, { innholdBlokker: undefined }), singlePage('e1', 'E', { innhold: undefined })];

    const rows = await getGuidanceRows();

    expect(rows.map((r) => [r.id, r.tekst])).toEqual([['ga', ''], ['a1', ''], ['e1', '']]);
  });

  test('every row has exactly the dataset columns', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1), stepArticle('x', 'X', ['root', 'ga', 'a1']), singlePage('e1', 'E')];
    const names = guidanceDataset.columns.map((c) => c.name).sort();

    for (const row of await getGuidanceRows()) expect(Object.keys(row).sort()).toEqual(names);
  });
});

describe('guidance text', () => {
  test('is the page text as markdown, with links made absolute', async () => {
    nodes = [root, singlePage('e1', 'E', { innhold: articleText('<h2>Om</h2><p>Les <a href="/artikler/x">mer</a></p>') })];

    expect((await rowById('e1')).tekst).toBe('## Om\n\nLes [mer](https://ki.norge.no/artikler/x)');
  });

  test('an obs box without a title gets its heading and keeps its text', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1, { innholdBlokker: blocks(['veiledningObs', { tittel: '', tekst: '<p>x</p>' }]) })];

    expect((await rowById('a1')).tekst).toMatch(/^### .*Obs\n\nx$/);
  });

  test('an accordion in a step gives its title in bold, then its text', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1, { innholdBlokker: blocks(['veiledningTrekkspill', { tittel: 'Tittel', innhold: '<p>Svar</p>' }]) })];

    expect((await rowById('a1')).tekst).toBe('**Tittel**\n\nSvar');
  });

  test('the read-more link of an info box is kept', async () => {
    const a = guide('ga', 'A', 'a');
    const info = { tittel: 'Info', innhold: '<p>Tekst</p>', lesMerTittel: 'Les mer om data', lesMerUrl: '/artikler/data' };
    nodes = [root, a, step('a1', a, 1, 1, { innholdBlokker: blocks(['veiledningInfo', info]) })];

    expect((await rowById('a1')).tekst).toContain('[Les mer om data](https://ki.norge.no/artikler/data)');
  });

  test('a byline without its own date shows the page date, as the page does', async () => {
    nodes = [root, singlePage('e1', 'E', {
      publisertDato: '2026-06-11',
      innhold: blocks(['artikkelByline', { navn: 'Standard Norge' }]),
    })];

    expect((await rowById('e1')).tekst).toContain('11. juni 2026');
  });

  test('internal links in every kind of page point to the page they link to', async () => {
    const a = guide('ga', 'A', 'a', { innholdBlokker: textBlocks(linkTo('a1', 'steget')) });
    nodes = [
      root, a, step('a1', a, 1, 1, { innholdBlokker: textBlocks(linkTo('a1', 'steget')) }),
      stepArticle('x', 'X', ['root', 'ga', 'a1'], { innhold: articleText(linkTo('a1', 'steget')) }),
      singlePage('e1', 'E', { innhold: articleText(linkTo('a1', 'steget')) }),
    ];

    for (const row of await getGuidanceRows()) {
      expect(row.tekst).toBe('[steget](https://ki.norge.no/veiledning/a/steg-a1)');
    }
  });

  test('a link to a page that is gone keeps its text and loses the link', async () => {
    nodes = [root, singlePage('e1', 'E', { innhold: articleText(linkTo('borte', 'den gamle siden')) })];

    expect((await rowById('e1')).tekst).toBe('den gamle siden');
  });
});

describe('guidance files', () => {
  test('answer 502 and no file when Umbraco fails', async () => {
    nodes = [root, singlePage('e1', 'E')];
    vi.mocked(fetch).mockImplementation(async () => new Response('down', { status: 500 }));

    for (const format of guidanceDataset.formats) {
      const response = await fileResponse(guidanceDataset, format);
      expect(response.status).toBe(502);
      expect(response.headers.get('Content-Disposition')).toBeNull();
    }
  });

  test('answer 502 when the lookup of an internal link in a page fails', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1), singlePage('e1', 'E', { innhold: articleText(linkTo('a1', 'steget')) })];
    failures.set('/item/a1', 500);

    expect((await fileResponse(guidanceDataset, 'jsonl')).status).toBe(502);
  });

  test('answer 502 when the lookup of an internal link in a step fails', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1), step('a2', a, 1, 2, { innholdBlokker: textBlocks(linkTo('a1', 'steget')) })];
    failures.set('/item/a1', 503);

    expect((await fileResponse(guidanceDataset, 'jsonl')).status).toBe(502);
  });

  test('answer 502 when the step of a step article cannot be looked up', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1), stepArticle('x', 'X', ['root', 'ga', 'a1'])];
    failures.set('ancestors:x', 500);

    expect((await fileResponse(guidanceDataset, 'jsonl')).status).toBe(502);
  });

  test('read past the first 100 items of a content type', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, ...Array.from({ length: 101 }, (_, i) => step(`s${i}`, a, 1, i + 1))];

    const rows = await getGuidanceRows();

    expect(rows.filter((r) => r.type === 'steg')).toHaveLength(101);
  });

  test('answer 502 when Umbraco reports more items than it gives', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1)];
    reportedTotal = 101;

    expect((await fileResponse(guidanceDataset, 'jsonl')).status).toBe(502);
  });

  test('answer 502 when a later page repeats an item, even though the count matches', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, ...Array.from({ length: 101 }, (_, i) => step(`s${i}`, a, 1, i + 1))];
    laterPagesShift = 1;

    expect((await fileResponse(guidanceDataset, 'jsonl')).status).toBe(502);
  });

  test('read every content type in a stable order: by creation date, then name', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [root, a, step('a1', a, 1, 1)];

    await getGuidanceRows();

    const collections = calls.filter((url) => url.searchParams.getAll('filter').some((f) => f.startsWith('contentType:')));
    expect(collections.length).toBeGreaterThan(0);
    for (const url of collections) expect(url.searchParams.getAll('sort')).toEqual(['createDate:asc', 'name:asc']);
  });

  test('fetch the steps once for all guides', async () => {
    const guides = ['a', 'b', 'c'].map((slug) => guide(`g${slug}`, slug.toUpperCase(), slug));
    nodes = [root, ...guides, ...guides.map((g) => step(`${g.id}1`, g, 1, 1))];

    await getGuidanceRows();

    expect(stepCollectionCalls()).toBe(1);
  });

  test('look up the ancestors of a step article once, also when a page links to it', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [
      root, a, step('a1', a, 1, 1),
      stepArticle('x', 'X', ['root', 'ga', 'a1']),
      singlePage('e1', 'E', { innhold: articleText(linkTo('x', 'artikkelen')) }),
    ];

    await getGuidanceRows();

    expect(calls.filter((url) => url.searchParams.get('fetch') === 'ancestors:x')).toHaveLength(1);
  });

  test('write publisert and endret as ISO times in UTC', async () => {
    nodes = [root, { ...singlePage('e1', 'E', { publisertDato: '2026-06-11' }), updateDate: '2026-06-12T08:09:10.5+02:00' }];

    const [row] = (await (await fileResponse(guidanceDataset, 'jsonl')).text()).trim().split('\n').map((line) => JSON.parse(line));

    expect(row).toMatchObject({ publisert: '2026-06-11T00:00:00.000Z', endret: '2026-06-12T06:09:10.500Z' });
  });
});
