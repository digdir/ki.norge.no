import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// The block renderers are Astro components, and the unit tests run without Astro's
// compiler. The stand-in returns the blocks' own HTML, so the markdown conversion is real.
vi.mock('./open-data-veiledninger-html', () => ({
  renderBlocksHtml: vi.fn(async (_kind: string, blocks?: { content: { innhold?: string } }[]) =>
    (blocks ?? []).map((block) => block.content.innhold ?? '').join('\n'),
  ),
}));

import { veiledningerDataset, getVeiledningRows } from './open-data-veiledninger';
import { fileResponse } from './open-data';

// A fake Umbraco Delivery API behind fetch: the real getters in umbraco.ts run
// against it, sorting included.
interface FakeNode {
  id: string;
  contentType: string;
  properties: Record<string, unknown>;
  parentIds?: string[];
  createDate?: string;
  updateDate?: string;
}

let nodes: FakeNode[] = [];
let failing = false;

function fakeDeliveryApi(input: RequestInfo | URL): Promise<Response> {
  if (failing) return Promise.resolve(new Response('down', { status: 500 }));
  const url = new URL(String(input));
  const ancestorsOf = url.searchParams.get('fetch')?.replace(/^ancestors:/, '');
  if (ancestorsOf) {
    const node = nodes.find((n) => n.id === ancestorsOf);
    const ancestors = (node?.parentIds ?? []).map((id) => nodes.find((n) => n.id === id)!).map(raw);
    return json({ total: ancestors.length, items: ancestors });
  }
  const itemId = url.pathname.match(/\/item\/([^/]+)$/)?.[1];
  if (itemId) {
    const node = nodes.find((n) => n.id === itemId);
    return node ? json(raw(node)) : Promise.resolve(new Response('not found', { status: 404 }));
  }
  const type = url.searchParams.getAll('filter').find((f) => f.startsWith('contentType:'))?.slice('contentType:'.length);
  const items = nodes.filter((n) => n.contentType === type).map(raw);
  return json({ total: items.length, items });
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

const veiledninger: FakeNode = { id: 'root', contentType: 'veiledninger', properties: {} };

function guide(id: string, tittel: string, slug: string, stegGruppeTittler = ''): FakeNode {
  return { id, contentType: 'veiledningGuide', properties: { tittel, slug, stegGruppeTittler }, parentIds: ['root'] };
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
      innholdBlokker: { items: [{ content: { contentType: 'veiledningTekst', properties: { innhold: `<p>Tekst ${id}</p>` } } }] },
      ...extra,
    },
    parentIds: ['root', guideNode.id],
  };
}

function stegartikkel(id: string, tittel: string, parents: string[]): FakeNode {
  return {
    id,
    contentType: 'stegartikkel',
    properties: { tittel, slug: `artikkel-${id}`, innhold: { items: [] } },
    parentIds: parents,
  };
}

function enkel(id: string, tittel: string, extra: Record<string, unknown> = {}): FakeNode {
  return {
    id,
    contentType: 'enkelVeiledning',
    properties: {
      tittel,
      slug: `enkel-${id}`,
      ingress: `Ingress ${id}`,
      innhold: { items: [{ content: { contentType: 'artikkelTekst', properties: { innhold: '<h2>Om</h2><p>Hei <strong>der</strong></p>' } } }] },
      ...extra,
    },
    parentIds: ['root'],
  };
}

beforeEach(() => {
  failing = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(fakeDeliveryApi as typeof fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('veiledninger dataset', () => {
  test('orders guides by title, steps by part then step, each stegartikkel after its step, enkle last', async () => {
    const b = guide('gb', 'B-veiledning', 'b');
    const a = guide('ga', 'A-veiledning', 'a');
    nodes = [
      veiledninger, b, a,
      step('a3', a, 2, 1), step('a2', a, 1, 2), step('a1', a, 1, 1),
      step('b1', b, 1, 1),
      stegartikkel('x', 'Artikkel', ['root', 'ga', 'a2']),
      enkel('e2', 'Zeta'), enkel('e1', 'Alfa'),
    ];

    const rows = await getVeiledningRows();

    expect(rows.map((r) => r.id)).toEqual(['a1', 'a2', 'x', 'a3', 'b1', 'e1', 'e2']);
    expect(rows.map((r) => r.type)).toEqual(['steg', 'steg', 'stegartikkel', 'steg', 'steg', 'enkel', 'enkel']);
  });

  test('a step links to its neighbours, and neste is empty on the last step', async () => {
    const a = guide('ga', 'A', 'a', 'Forberede\nGjennomføre');
    nodes = [veiledninger, a, step('a1', a, 1, 1), step('a2', a, 1, 2), step('a3', a, 2, 1)];

    const [first, middle, last] = await getVeiledningRows();

    expect(first).toMatchObject({ forrige: '', neste: 'https://ki.norge.no/veiledning/a/steg-a2' });
    expect(middle).toMatchObject({
      url: 'https://ki.norge.no/veiledning/a/steg-a2',
      forrige: 'https://ki.norge.no/veiledning/a/steg-a1',
      neste: 'https://ki.norge.no/veiledning/a/steg-a3',
    });
    expect(last).toMatchObject({ forrige: 'https://ki.norge.no/veiledning/a/steg-a2', neste: '' });
  });

  test('a step gets the part title from the guide, and "Steg n" when the guide has none for it', async () => {
    const a = guide('ga', 'A', 'a', 'Forberede');
    nodes = [veiledninger, a, step('a1', a, 1, 2), step('a2', a, 2, 1)];

    const [first, second] = await getVeiledningRows();

    expect(first).toMatchObject({ veiledning: 'A', del_nr: 1, del: 'Forberede', steg_nr: 2 });
    expect(second).toMatchObject({ del_nr: 2, del: 'Steg 2', steg_nr: 1 });
  });

  test('a stegartikkel takes its place from the step above it in the Umbraco tree', async () => {
    const a = guide('ga', 'A', 'a', 'Forberede');
    nodes = [veiledninger, a, step('a1', a, 1, 3), stegartikkel('x', 'Artikkel', ['root', 'ga', 'a1'])];

    const article = (await getVeiledningRows())[1];

    expect(article).toMatchObject({
      url: 'https://ki.norge.no/veiledning/a/steg-a1/artikkel-x',
      veiledning: 'A',
      del_nr: 1,
      del: 'Forberede',
      steg_nr: 3,
      forrige: '',
      neste: '',
    });
  });

  test('leaves out a stegartikkel that is not under a step', async () => {
    nodes = [veiledninger, stegartikkel('x', 'Løs', ['root'])];

    expect(await getVeiledningRows()).toEqual([]);
  });

  test('sprak is nn when the page is marked nynorsk, else nb', async () => {
    nodes = [veiledninger, enkel('e1', 'Bokmål'), enkel('e2', 'Nynorsk', { erNynorsk: true })];

    const rows = await getVeiledningRows();

    expect(rows.map((r) => [r.tittel, r.sprak])).toEqual([['Bokmål', 'nb'], ['Nynorsk', 'nn']]);
  });

  test('tekst is the page text as markdown, with links made absolute', async () => {
    nodes = [veiledninger, enkel('e1', 'E', {
      innhold: { items: [{ content: { contentType: 'artikkelTekst', properties: { innhold: '<h2>Om</h2><p>Les <a href="/artikler/x">mer</a></p>' } } }] },
    })];

    const [row] = await getVeiledningRows();

    expect(row.tekst).toBe('## Om\n\nLes [mer](https://ki.norge.no/artikler/x)');
  });

  test('internal links in enkle veiledninger and stegartikler point to the page they link to', async () => {
    const a = guide('ga', 'A', 'a');
    const link = '<p><a href="#" data-internal-link-id="a1" data-internal-link-type="document">steget</a></p>';
    const withLink = { innhold: { items: [{ content: { contentType: 'artikkelTekst', properties: { innhold: link } } }] } };
    const article = stegartikkel('x', 'X', ['root', 'ga', 'a1']);
    article.properties = { ...article.properties, ...withLink };
    nodes = [veiledninger, a, step('a1', a, 1, 1), article, enkel('e1', 'E', withLink)];

    const rows = await getVeiledningRows();

    for (const row of rows.filter((r) => r.type !== 'steg')) {
      expect(row.tekst).toBe('[steget](https://ki.norge.no/veiledning/a/steg-a1)');
    }
  });

  test('a page without text is kept, with empty tekst', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [veiledninger, a, step('a1', a, 1, 1, { innholdBlokker: undefined }), enkel('e1', 'E', { innhold: undefined })];

    const rows = await getVeiledningRows();

    expect(rows.map((r) => [r.id, r.tekst])).toEqual([['a1', ''], ['e1', '']]);
  });

  test('every row has exactly the dataset columns', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [veiledninger, a, step('a1', a, 1, 1), stegartikkel('x', 'X', ['root', 'ga', 'a1']), enkel('e1', 'E')];
    const names = veiledningerDataset.columns.map((c) => c.name).sort();

    for (const row of await getVeiledningRows()) expect(Object.keys(row).sort()).toEqual(names);
  });

  test('publisert and endret come from Umbraco', async () => {
    nodes = [veiledninger, { ...enkel('e1', 'E'), createDate: '2025-05-06T07:08:09Z', updateDate: '2026-06-07T08:09:10Z' }];

    const [row] = await getVeiledningRows();

    expect(row).toMatchObject({ publisert: '2025-05-06T07:08:09Z', endret: '2026-06-07T08:09:10Z' });
  });

  test('answers 502 and no file when Umbraco fails', async () => {
    nodes = [veiledninger, enkel('e1', 'E')];
    failing = true;

    for (const format of veiledningerDataset.formats) {
      const response = await fileResponse(veiledningerDataset, format);
      expect(response.status).toBe(502);
      expect(response.headers.get('Content-Disposition')).toBeNull();
    }
  });

  test('answers 502 when the step of a stegartikkel cannot be looked up', async () => {
    const a = guide('ga', 'A', 'a');
    nodes = [veiledninger, a, step('a1', a, 1, 1), stegartikkel('x', 'X', [])];

    const response = await fileResponse(veiledningerDataset, 'jsonl');

    expect(response.status).toBe(502);
  });
});
