import { storagePath } from './keys';
import { stripCommentsAndInlineScripts } from './html';
import { hasFileExtension } from './paths';

/**
 * Finds same-origin static files (CSS, JS, images, fonts, favicons ...) referenced by an HTML page, a CSS file
 * or a JavaScript module, so they can be stored in the snapshot next to the pages.
 *
 * Page links (no file extension) are ignored: pages come from the sitemap.
 * Umbraco media (/media/...) is included, so images and documents work in fallback mode. Media keeps its image
 * parameters (?width=698&height=488 for ImageSharp, see storagePath), so the snapshot stores the same resized file
 * the page shows. Other files are stored by pathname only.
 */
// component-url, renderer-url and before-hydration-url are how Astro islands load their JavaScript
// (<astro-island component-url="/SiteLayout.js" renderer-url="/client.js">). Without them no React component runs.
const ATTRIBUTE_PATTERN = /\b(?:src|href|component-url|renderer-url|before-hydration-url)\s*=\s*["']([^"']+)["']/gi;
const SRCSET_PATTERN = /\bsrcset\s*=\s*["']([^"']+)["']/gi;
// Case-sensitive on purpose: CSS uses url(...), while JavaScript has `new URL(...)`, which is not a file reference.
const CSS_URL_PATTERN = /\burl\(\s*["']?([^"')]+)["']?\s*\)/g;

// JavaScript modules: static and dynamic imports (from"./vendor.js", import("./chunk.js"), import"./x.js").
const SCRIPT_IMPORT_PATTERN = /\b(?:from|import)\s*\(?\s*["'`]([^"'`\s]+\.m?js)["'`]/g;
// Absolute paths to static files written as strings in JavaScript ("/assets/img/x.svg").
const SCRIPT_ASSET_PATTERN = /["'`](\/[A-Za-z0-9_.\/-]+\.(?:png|svg|jpe?g|webp|avif|gif|ico|woff2?|css|m?js|json))["'`]/g;

const EXCLUDED_PREFIXES = ['/api/'];

/** Finds the modules and static files a JavaScript file loads. */
export function extractScriptAssetPaths(body: string, scriptUrl: string, siteOrigin: string): string[] {
	const candidates: string[] = [];
	for (const match of body.matchAll(SCRIPT_IMPORT_PATTERN)) candidates.push(match[1]);
	for (const match of body.matchAll(SCRIPT_ASSET_PATTERN)) candidates.push(match[1]);
	return toSameOriginFiles(candidates, scriptUrl, siteOrigin);
}

export function extractAssetPaths(body: string, pageUrl: string, siteOrigin: string): string[] {
	const candidates: string[] = [];
	body = stripCommentsAndInlineScripts(body);

	for (const match of body.matchAll(ATTRIBUTE_PATTERN)) candidates.push(match[1]);
	for (const match of body.matchAll(SRCSET_PATTERN)) {
		for (const entry of match[1].split(',')) candidates.push(entry.trim().split(/\s+/)[0]);
	}
	for (const match of body.matchAll(CSS_URL_PATTERN)) candidates.push(match[1]);

	return toSameOriginFiles(candidates, pageUrl, siteOrigin);
}

function toSameOriginFiles(candidates: string[], baseUrl: string, siteOrigin: string): string[] {
	const paths = new Set<string>();

	for (const candidate of candidates) {
		if (!candidate || candidate.startsWith('data:') || candidate.startsWith('#')) continue;

		const url = toSameOriginUrl(candidate, baseUrl, siteOrigin);
		if (!url) continue;
		if (EXCLUDED_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) continue;
		if (!hasFileExtension(url.pathname)) continue;

		paths.add(storagePath(url));
	}

	return [...paths];
}

/** Resolves a reference found in HTML, CSS or JavaScript. Null if it is invalid or points to another site. */
function toSameOriginUrl(reference: string, baseUrl: string, siteOrigin: string): URL | null {
	try {
		// Attribute values in HTML escape & as &amp; (src="/media/a.png??rmode=max&amp;width=698").
		const url = new URL(reference.replace(/&amp;/gi, '&'), baseUrl);
		return url.origin === new URL(siteOrigin).origin ? url : null;
	} catch {
		return null;
	}
}

