import { afterEach, describe, expect, test, vi } from 'vitest';
import { CmsUnavailableError, isCmsUnavailable, renderOrCmsUnavailable } from './cms-unavailable';
import { fetchAllPublishedContent, getArtikkel } from './umbraco';

// The middleware answers CmsUnavailableError with the 503 page, so a detail page gives "Vi er straks tilbake"
// during an outage instead of an empty 500.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('isCmsUnavailable', () => {
  test('recognises the error, also from another copy of the module', () => {
    const copy = Object.assign(new Error('x'), { name: 'CmsUnavailableError' });
    expect(isCmsUnavailable(new CmsUnavailableError('x'))).toBe(true);
    expect(isCmsUnavailable(copy)).toBe(true);
    expect(isCmsUnavailable(new Error('x'))).toBe(false);
    expect(isCmsUnavailable('CmsUnavailableError')).toBe(false);
  });
});

describe('renderOrCmsUnavailable', () => {
  const unavailablePage = () => new Response('Vi er straks tilbake', { status: 503 });

  test('answers with the 503 page when the CMS is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const rewrite = vi.fn(async () => unavailablePage());
    const response = await renderOrCmsUnavailable(async () => { throw new CmsUnavailableError('down'); }, { rewrite });
    expect(rewrite).toHaveBeenCalledWith('/503');
    expect(response.status).toBe(503);
  });

  test('throws other errors on, so a bug does not look like an outage', async () => {
    const rewrite = vi.fn(async () => unavailablePage());
    await expect(renderOrCmsUnavailable(async () => { throw new TypeError('bug'); }, { rewrite })).rejects.toThrow('bug');
    expect(rewrite).not.toHaveBeenCalled();
  });

  test('passes the page through when it renders', async () => {
    const rewrite = vi.fn(async () => unavailablePage());
    const response = await renderOrCmsUnavailable(async () => new Response('side'), { rewrite });
    expect(await response.text()).toBe('side');
    expect(rewrite).not.toHaveBeenCalled();
  });
});

describe('fetching from Umbraco', () => {
  test('throws CmsUnavailableError when the Delivery API answers with an error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 502, statusText: 'Bad Gateway' })));
    await expect(getArtikkel('en-artikkel')).rejects.toBeInstanceOf(CmsUnavailableError);
  });

  test('throws CmsUnavailableError when the Delivery API cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(getArtikkel('en-artikkel')).rejects.toBeInstanceOf(CmsUnavailableError);
  });

  test('throws CmsUnavailableError when the first page of the content crawl fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    await expect(fetchAllPublishedContent()).rejects.toBeInstanceOf(CmsUnavailableError);
  });

  test('keeps what the content crawl got when a later page fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const firstPage = { total: 150, items: Array.from({ length: 100 }, (_, i) => ({ id: String(i), contentType: 'artikkel', properties: {} })) };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(firstPage)).mockResolvedValue(new Response('down', { status: 503 })));
    await expect(fetchAllPublishedContent()).resolves.toHaveLength(100);
  });

  test('still answers null for a slug that does not exist', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ total: 0, items: [] })));
    await expect(getArtikkel('finnes-ikke')).resolves.toBeNull();
  });
});
