// One pass, so whichever starts first wins: a comment that mentions "<script>" does not hide the markup after it,
// and "<!--" inside a script does not hide the markup after the script.
const COMMENT_OR_INLINE_SCRIPT_PATTERN = /<!--[\s\S]*?-->|(<script\b[^>]*>)[\s\S]*?<\/script[^>]*>/gi;

/**
 * Removes HTML comments, and the code of inline scripts but keeps the opening tag (it may have src=...). Neither holds
 * markup: links and file references in scripts are code (Astro's island loader has new URL(...)), and those in
 * comments are text.
 */
export function stripCommentsAndInlineScripts(html: string): string {
	return html.replace(COMMENT_OR_INLINE_SCRIPT_PATTERN, (_match, scriptStart?: string) => (scriptStart ? `${scriptStart}</script>` : ''));
}
