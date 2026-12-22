/**
 * Fallback mode: when fallback:mode is "on" in KV, requests the edge cache cannot answer go to the snapshot of the
 * site in R2 (apps/snapshot-kinorgeportal) instead of the frontend. Turned on and off by hand, see
 * docs/snapshot-fallback.md. Environments without the SNAPSHOT and FALLBACK_KV bindings are never in fallback mode.
 */
export type FallbackSwitchEnv = {
	SNAPSHOT?: Fetcher;
	FALLBACK_KV?: KVNamespace;
};

const FALLBACK_MODE_KEY = "fallback:mode";
// KV is read at most every 15 seconds per isolate, so turning fallback on or off reaches everyone within a minute.
const MEMO_TTL_MS = 15_000;

let memo: { on: boolean; expires: number } | undefined;

/** For tests: forget the value cached in this isolate. */
export function resetFallbackSwitch(): void {
	memo = undefined;
}

export async function isFallbackOn(env: FallbackSwitchEnv, now = Date.now()): Promise<boolean> {
	if (!env.SNAPSHOT || !env.FALLBACK_KV) return false;

	if (memo && memo.expires > now) return memo.on;
	let on = false;
	try {
		on = (await env.FALLBACK_KV.get(FALLBACK_MODE_KEY, { cacheTtl: 30 })) === "on";
	} catch (error) {
		// KV unavailable: keep normal behaviour rather than failing every request.
		console.error(`Could not read ${FALLBACK_MODE_KEY}: ${error}`);
	}
	memo = { on, expires: now + MEMO_TTL_MS };
	return on;
}
