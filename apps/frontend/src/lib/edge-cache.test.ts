import { describe, expect, test } from 'vitest';
import { edgeCacheControl } from './edge-cache';
import { DEGRADED_CACHE_CONTROL } from './digdir-events';

describe('edgeCacheControl', () => {
  test('caches a page for 10 minutes at the edge, and makes the browser revalidate', () => {
    expect(edgeCacheControl(null)).toBe('public, s-maxage=600, max-age=0, must-revalidate');
    expect(edgeCacheControl('')).toBe('public, s-maxage=600, max-age=0, must-revalidate');
  });

  test('keeps a shorter s-maxage the page asks for, as when digdir.no failed', () => {
    expect(edgeCacheControl(DEGRADED_CACHE_CONTROL)).toBe('public, s-maxage=60, max-age=0, must-revalidate');
  });

  test('never caches longer than 10 minutes', () => {
    expect(edgeCacheControl('public, s-maxage=86400')).toBe('public, s-maxage=600, max-age=0, must-revalidate');
  });
});
