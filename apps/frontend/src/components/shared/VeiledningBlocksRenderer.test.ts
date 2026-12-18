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

  test('the hidden type and the title read as "Info: Hva er en språkmodell", one space apart', async () => {
    const heading = headingOf(await render([boxes[0].block]));

    expect(heading?.textContent).toBe('Info: Hva er en språkmodell');
  });

  test('an obs box without a title is read as "Obs", not "Obs: Obs"', async () => {
    const heading = headingOf(await render([{ contentType: 'veiledningObs', content: { tittel: '', tekst: '<p>Tekst</p>' } }]));

    expect(heading?.textContent).toBe('Obs');
    expect(heading?.querySelector('.ds-sr-only')).toBeNull();
  });

  const titlesWithType: { block: UmbracoBlock; title: string }[] = [
    { block: { contentType: 'veiledningObs', content: { tittel: 'Obs! KI trenger godt strukturerte data', tekst: '<p>Tekst</p>' } }, title: 'Obs! KI trenger godt strukturerte data' },
    { block: { contentType: 'veiledningObs', content: { tittel: 'obs: husk personvernet', tekst: '<p>Tekst</p>' } }, title: 'obs: husk personvernet' },
    { block: { contentType: 'veiledningEksempel', content: { tittel: 'Eksempel', innhold: '<p>Tekst</p>' } }, title: 'Eksempel' },
    { block: { contentType: 'veiledningInfo', content: { tittel: 'Info om datakilder', innhold: '<p>Tekst</p>' } }, title: 'Info om datakilder' },
    { block: { contentType: 'veiledningObs', content: { tittel: 'Obs. Husk personvernet', tekst: '<p>Tekst</p>' } }, title: 'Obs. Husk personvernet' },
    { block: { contentType: 'veiledningObs', content: { tittel: 'Obs\u00a0KI trenger data', tekst: '<p>Tekst</p>' } }, title: 'Obs\u00a0KI trenger data' },
    { block: { contentType: 'veiledningEksempel', content: { tittel: 'Eksempel, fra NAV', innhold: '<p>Tekst</p>' } }, title: 'Eksempel, fra NAV' },
  ];

  test.each(titlesWithType)('a title that already starts with its type, "$title", gets no hidden label', async ({ block, title }) => {
    const heading = headingOf(await render([block]));

    expect(heading?.querySelector('.ds-sr-only')).toBeNull();
    expect(heading?.textContent).toBe(title);
  });

  const titlesOnlyStartingWithTheLetters: { block: UmbracoBlock; label: string }[] = [
    { block: { contentType: 'veiledningInfo', content: { tittel: 'Informasjonssikkerhet', innhold: '<p>Tekst</p>' } }, label: 'Info: ' },
    { block: { contentType: 'veiledningObs', content: { tittel: 'Observasjon av data', tekst: '<p>Tekst</p>' } }, label: 'Obs: ' },
  ];

  test.each(titlesOnlyStartingWithTheLetters)('a title where the type word runs on into a longer word keeps the hidden "$label"', async ({ block, label }) => {
    const heading = headingOf(await render([block]));

    expect(heading?.querySelector('.ds-sr-only')?.textContent).toBe(label);
  });

  test('an info box without a title still names its type to screen readers, as "Info:"', async () => {
    const { document } = parseHTML(`<main>${await render([{ contentType: 'veiledningInfo', content: { tittel: '', innhold: '<p>Tekst</p>' } }])}</main>`);

    expect(document.querySelector('.veiledning-modul-head .ds-sr-only')?.textContent).toBe('Info:');
  });

  test('the markdown of an example box without a title names the type as a lead-in, "Eksempel:"', async () => {
    const html = await render([{ contentType: 'veiledningEksempel', content: { tittel: '', innhold: '<ul><li>Egne sensorer</li></ul>' } }]);

    const page = htmlToMarkdown(`<html><body><main><h1>Veiledning</h1>${html}</main></body></html>`, 'https://ki.norge.no/veiledning/test');

    expect(page?.markdown).toMatch(/^Eksempel:\n\n- Egne sensorer$/m);
  });

  test('the markdown of an obs box starts its title with "Obs:"', async () => {
    const html = await render([{ contentType: 'veiledningObs', content: { tittel: 'Husk personvernet', tekst: '<p>Ikke del persondata.</p>' } }]);

    const page = htmlToMarkdown(`<html><body><main><h1>Veiledning</h1>${html}</main></body></html>`, 'https://ki.norge.no/veiledning/test');

    expect(page?.markdown).toMatch(/^### Obs: Husk personvernet$/m);
  });
});
