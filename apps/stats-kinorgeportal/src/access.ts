import { createRemoteJWKSet, jwtVerify } from 'jose';

// Cloudflare Access signs a JWT for every request it lets through. Checking it here means the page stays closed
// even if the Worker is given an address that Access does not cover.
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export type AccessResult = { ok: true; email: string } | { ok: false; status: 401 | 403 | 503; reason: string };

export async function checkAccess(request: Request, env: Env): Promise<AccessResult> {
	const url = new URL(request.url);
	if (env.LOCAL_DEV === 'true' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
		return { ok: true, email: 'local-dev' };
	}

	const team = URL.canParse(env.ACCESS_TEAM_DOMAIN) ? new URL(env.ACCESS_TEAM_DOMAIN).origin : '';
	if (!team || !env.ACCESS_AUD) {
		return { ok: false, status: 503, reason: 'Cloudflare Access er ikke satt opp for denne siden ennå.' };
	}

	const token = request.headers.get('Cf-Access-Jwt-Assertion');
	if (!token) return { ok: false, status: 401, reason: 'Mangler innlogging fra Cloudflare Access.' };

	let keys = keySets.get(team);
	if (!keys) {
		keys = createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`));
		keySets.set(team, keys);
	}
	try {
		const { payload } = await jwtVerify(token, keys, { issuer: team, audience: env.ACCESS_AUD });
		return { ok: true, email: typeof payload.email === 'string' ? payload.email : '' };
	} catch (error) {
		// Says which check failed, such as an `aud` that is not ACCESS_AUD, without logging the token.
		const { code, claim } = error as { code?: string; claim?: string };
		console.warn(`Refused an Access token: ${code ?? 'unknown error'}${claim ? ` (${claim})` : ''}`);
		return { ok: false, status: 403, reason: 'Innloggingen fra Cloudflare Access er ikke gyldig.' };
	}
}
