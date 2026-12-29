import { stripCommentsAndInlineScripts } from './html';
import { storagePath } from './keys';
import { hasFileExtension } from './paths';

/**
 * Finds internal page links (<a href>) in captured HTML.
 *
 * Used to discover pages that are linked from the site but missing from the page list (sitemap + extra paths),
 * so they can be reported in the manifest as "unlisted". Static files are handled by assets.ts.
 */
const ANCHOR_HREF_PATTERN = /<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi;

const EXCLUDED_PREFIXES = ['/media/', '/api/', '/health'];

/**
 * Returns the normalized paths ("/a/b", see storagePath) of same-origin page links. Query parameters (such as the
 * ?fra= link labels) and #anchors are dropped, except the few that change the page, like ?side= on /eksempler.
 * Case is kept: R2 keys are case-sensitive, so a link with different case is a real gap in the fallback.
 */
export function extractPageLinks(html: string, pageUrl: string, siteOrigin: string): string[] {
	const origin = new URL(siteOrigin).origin;
	const links = new Set<string>();
	html = stripCommentsAndInlineScripts(html);

	for (const match of html.matchAll(ANCHOR_HREF_PATTERN)) {
		const href = decodeHtmlEntities(match[1].trim());
		if (!href || href.startsWith('#')) continue;

		let url: URL;
		try {
			url = new URL(href, pageUrl);
		} catch {
			continue;
		}

		// Other sites, mailto:, tel:, javascript: all have a different origin.
		if (url.origin !== origin) continue;
		if (EXCLUDED_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) continue;
		if (hasFileExtension(url.pathname)) continue;

		links.add(storagePath(url));
	}

	return [...links];
}


function decodeHtmlEntities(value: string): string {
	// &amp; last, so '&amp;#47;' becomes '&#47;' and not '/'.
	return value.replaceAll('&#x2F;', '/').replaceAll('&#47;', '/').replaceAll('&amp;', '&');
}
