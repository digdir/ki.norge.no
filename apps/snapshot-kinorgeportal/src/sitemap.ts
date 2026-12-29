import { pagePath } from './keys';

/**
 * Extracts unique pathnames from a sitemap.xml (urlset) document.
 *
 * The frontend lists every page in one /sitemap.xml, so one document covers the whole site.
 */
export function parseSitemapPaths(xml: string): string[] {
	const paths = new Set<string>();

	for (const match of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
		try {
			paths.add(pagePath(new URL(decodeXmlEntities(match[1])).pathname));
		} catch {
			// Ignore malformed entries rather than failing the whole snapshot.
		}
	}

	return [...paths];
}

function decodeXmlEntities(value: string): string {
	return value
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&quot;', '"')
		.replaceAll('&apos;', "'")
		.replaceAll('&amp;', '&');
}
