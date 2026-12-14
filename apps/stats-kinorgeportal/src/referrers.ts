export type ReferrerCategory = 'internal' | 'direct' | 'search' | 'ai' | 'public' | 'social' | 'other';

const AI_ASSISTANTS = [
	'chatgpt.com',
	'chat.openai.com',
	'perplexity.ai',
	'copilot.microsoft.com',
	// Microsoft 365 Copilot, which many in the public sector have through work.
	'copilot.cloud.microsoft',
	'm365.cloud.microsoft',
	'gemini.google.com',
	'notebooklm.google.com',
	'claude.ai',
	'chat.mistral.ai',
	'chat.deepseek.com',
	'you.com',
	'poe.com',
	'meta.ai',
	'grok.com',
];
const SEARCH_ENGINES = [
	'bing.com',
	'duckduckgo.com',
	'ecosia.org',
	'kvasir.no',
	'startpage.com',
	'qwant.com',
	'search.brave.com',
	'baidu.com',
	// The Google app on Android sends its package name as the referrer.
	'com.google.android.googlequicksearchbox',
];
// The audience of ki.norge.no. Any *.kommune.no and *.fylkeskommune.no counts too.
const PUBLIC_SECTOR = [
	'norge.no',
	'regjeringen.no',
	'digdir.no',
	'altinn.no',
	'altinn.cloud',
	'idporten.no',
	'nav.no',
	'skatteetaten.no',
	'brreg.no',
	'ssb.no',
	'datatilsynet.no',
	'nkom.no',
	'nsm.no',
	'dfo.no',
	'anskaffelser.no',
	'ks.no',
	'stortinget.no',
	'lovdata.no',
	'udir.no',
	'helsedirektoratet.no',
	'nhn.no',
	'statsforvalteren.no',
	'politiet.no',
	'arkivverket.no',
	'forskningsradet.no',
	'kommune.no',
	'fylkeskommune.no',
];
const SOCIAL_MEDIA = [
	'linkedin.com',
	'lnkd.in',
	'facebook.com',
	'instagram.com',
	'x.com',
	't.co',
	'twitter.com',
	'youtube.com',
	'reddit.com',
	'bsky.app',
	'threads.net',
	'threads.com',
	'mastodon.social',
	// The LinkedIn and Facebook apps on Android send their package names as the referrer.
	'com.linkedin.android',
	'com.facebook.katana',
];

function matches(host: string, domain: string): boolean {
	return host === domain || host.endsWith(`.${domain}`);
}

// `site` is the site's own host: a link from one of its pages to another is no way in from outside. Its subdomains,
// such as the CMS's preview, are editors at work, not a way in either.
export function referrerCategory(host: string, site: string): ReferrerCategory {
	if (host === '') return 'direct';
	if (matches(host, site)) return 'internal';
	// gemini.google.com is an assistant, so assistants are matched before Google search.
	if (AI_ASSISTANTS.some((d) => matches(host, d))) return 'ai';
	if (/^(www\.)?(google|yandex)\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host) || /(^|\.)search\.yahoo\.com$/.test(host)) return 'search';
	if (SEARCH_ENGINES.some((d) => matches(host, d))) return 'search';
	if (SOCIAL_MEDIA.some((d) => matches(host, d))) return 'social';
	if (PUBLIC_SECTOR.some((d) => matches(host, d))) return 'public';
	return 'other';
}
