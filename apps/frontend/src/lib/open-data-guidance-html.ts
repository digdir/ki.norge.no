import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ArticleBlocksRenderer from '../components/shared/ArticleBlocksRenderer.astro';
import VeiledningBlocksRenderer from '../components/shared/VeiledningBlocksRenderer.astro';
import type { UmbracoBlock } from './umbraco';

export type BlockKind = 'veiledning' | 'artikkel';

// Renders the blocks with the same components the guidance pages use, so the
// text in the dataset is the text on the page. Kept apart from the dataset so the
// unit tests, which run without Astro's compiler, can replace it.
let container: Promise<AstroContainer> | undefined;

export async function renderBlocksHtml(kind: BlockKind, blocks: UmbracoBlock[] | undefined): Promise<string> {
  if (!blocks || blocks.length === 0) return '';
  const renderer = kind === 'veiledning' ? VeiledningBlocksRenderer : ArticleBlocksRenderer;
  return (await sharedContainer()).renderToString(renderer, { props: { blocks } });
}

function sharedContainer(): Promise<AstroContainer> {
  container ??= AstroContainer.create().catch((error) => {
    container = undefined;
    throw error;
  });
  return container;
}
