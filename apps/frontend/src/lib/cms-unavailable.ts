import type { APIContext } from 'astro';

/**
 * Thrown when the Umbraco Delivery API cannot be reached or answers with an error. The middleware answers it with
 * the 503 page, so an outage gives "Vi er straks tilbake" and not an empty 500.
 */
export class CmsUnavailableError extends Error {
  override name = 'CmsUnavailableError';
}

// Compared by name as well, since the error can come from another copy of the module in the bundle.
export function isCmsUnavailable(error: unknown): boolean {
  return error instanceof CmsUnavailableError || (error instanceof Error && error.name === 'CmsUnavailableError');
}

/**
 * Renders the page, or the 503 page when it could not get its content from the CMS. Without this a detail page gave
 * an empty 500, and the snapshot of the site and the cache worker treat a 503 as temporary. Other errors are thrown
 * on, so a bug is not hidden behind "Vi er straks tilbake".
 */
export async function renderOrCmsUnavailable(
  render: () => Promise<Response>,
  context: Pick<APIContext, 'rewrite'>,
): Promise<Response> {
  try {
    return await render();
  } catch (error) {
    if (!isCmsUnavailable(error)) throw error;
    console.error('[cms] unavailable, answering with the 503 page', error);
    return context.rewrite('/503');
  }
}
