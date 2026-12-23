const EDGE_MAX_AGE = 60 * 10; // 10 minutes edge cache (s-maxage)

/**
 * Cache-Control for a page that may be cached. Cached at the edge (s-maxage), but the browser
 * must revalidate every navigation (max-age=0, must-revalidate). That prevents the browser from
 * serving stale HTML that points to _astro asset hashes a later deploy has deleted -> 404 on
 * CSS/JS -> unstyled page. A page may ask for a shorter s-maxage in its own Cache-Control, as
 * when digdir.no failed for the calendar, but never a longer one.
 */
export function edgeCacheControl(pageCacheControl: string | null): string {
  const requested = pageCacheControl?.match(/\bs-maxage=(\d+)/)?.[1];
  const maxAge = requested === undefined ? EDGE_MAX_AGE : Math.min(Number(requested), EDGE_MAX_AGE);
  return `public, s-maxage=${maxAge}, max-age=0, must-revalidate`;
}
