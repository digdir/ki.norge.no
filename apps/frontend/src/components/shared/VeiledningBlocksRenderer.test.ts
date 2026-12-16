import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { parseHTML } from 'linkedom';
import { describe, expect, test } from 'vitest';
import { htmlToMarkdown } from '../../lib/html-to-markdown';
import type { UmbracoBlock } from '../../lib/umbraco';
import VeiledningBlocksRenderer from './VeiledningBlocksRenderer.astro';

async function render(blocks: UmbracoBlock[]): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(VeiledningBlocksRenderer, { props: { blocks } });
}

function headingOf(html: string) {
  const { document } = parseHTML(`<main>${html}</main>`);
  return document.querySelector('.veiledning-modul h3');
}

const boxes: { block: UmbracoBlock; label: string }[] = [
  { block: { contentType: 'veiledningInfo', content: { tittel: 'Hva er en språkmodell', innhold: '<p>Tekst</p>' } }, label: 'Info: ' },
  { block: { contentType: 'veiledningEksempel', content: { tittel: 'Slik gjorde NAV det', innhold: '<p>Tekst</p>' } }, label: 'Eksempel: ' },
  { block: { contentType: 'veiledningObs', content: { tittel: 'Husk personvernet', tekst: '<p>Tekst</p>' } }, label: 'Obs: ' },
];

describe('the box types are told apart without colour', () => {
  test.each(boxes)('a $block.contentType box starts its title with a visually hidden "$label"', async ({ block, label }) => {
    const heading = headingOf(await render([block]));

    const hidden = heading?.querySelector('.ds-sr-only');
    expect(hidden?.textContent).toBe(label);
    expect(heading?.textContent?.startsWith(label)).toBe(true);
  });

  test('an obs box without a title is still read as "Obs: Obs"', async () => {
    const heading = headingOf(await render([{ contentType: 'veiledningObs', content: { tittel: '', tekst: '<p>Tekst</p>' } }]));

    expect(heading?.textContent).toBe('Obs: Obs');
  });

  test('an info box without a title still names its type to screen readers', async () => {
    const { document } = parseHTML(`<main>${await render([{ contentType: 'veiledningInfo', content: { tittel: '', innhold: '<p>Tekst</p>' } }])}</main>`);

    expect(document.querySelector('.veiledning-modul-head .ds-sr-only')?.textContent).toBe('Info');
  });

  test('the markdown of an obs box starts its title with "Obs:"', async () => {
    const html = await render([{ contentType: 'veiledningObs', content: { tittel: 'Husk personvernet', tekst: '<p>Ikke del persondata.</p>' } }]);

    const page = htmlToMarkdown(`<html><body><main><h1>Veiledning</h1>${html}</main></body></html>`, 'https://ki.norge.no/veiledning/test');

    expect(page?.markdown).toMatch(/^### Obs: Husk personvernet$/m);
  });
});
