import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { expect, test } from 'vitest';
import { htmlToMarkdown } from '../../lib/html-to-markdown';
import { formatEventDateBox, formatHendelseDato } from '../../lib/kalender';
import EventCard from './EventCard.astro';

test('the markdown version of a card has the date once, although the page has it in two layouts', async () => {
  const period = ['2026-12-31T00:00:00', '2027-01-10T00:00:00'] as const;
  const container = await AstroContainer.create();
  const html = await container.renderToString(EventCard, {
    props: { title: 'Hackathon', date: formatHendelseDato(...period), dateBox: formatEventDateBox(...period) },
  });

  const { markdown } = htmlToMarkdown(`<main>${html}</main>`, 'https://ki.norge.no')!;

  expect(markdown.replaceAll('\u00a0', ' ')).toContain('31. desember 2026 – 10. januar 2027');
  expect(markdown.match(/januar/g)).toHaveLength(1);
});
