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
