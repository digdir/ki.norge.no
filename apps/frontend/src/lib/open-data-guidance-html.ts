import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ArticleBlocksRenderer from '../components/shared/ArticleBlocksRenderer.astro';
import VeiledningBlocksRenderer from '../components/shared/VeiledningBlocksRenderer.astro';
import type { UmbracoBlock } from './umbraco';

export type BlockKind = 'guidance' | 'article';

// The same components the guidance pages render their blocks with, so the text
// in the dataset is the text on the page.
let container: Promise<AstroContainer> | undefined;

export async function renderBlocksHtml(
  kind: BlockKind,
  blocks: UmbracoBlock[] | undefined,
  defaultDate?: string,
): Promise<string> {
  if (!blocks || blocks.length === 0) return '';
  if (kind === 'guidance') return (await sharedContainer()).renderToString(VeiledningBlocksRenderer, { props: { blocks } });
  return (await sharedContainer()).renderToString(ArticleBlocksRenderer, { props: { blocks, defaultDate } });
}

function sharedContainer(): Promise<AstroContainer> {
  container ??= AstroContainer.create().catch((error) => {
    container = undefined;
    throw error;
  });
  return container;
}
