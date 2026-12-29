import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { isFallbackOn, resetFallbackSwitch } from "../src/fallback-switch";

const CACHEABLE = { "Cache-Control": "public, s-maxage=3600" };

function fakeKv(mode: string | null, fail = false) {
	const get = vi.fn(async () => {
		if (fail) throw new Error("kv down");
		return mode;
	});
	return { get } as unknown as KVNamespace & { get: typeof get };
}

const fromSnapshot = () => new Response("fra snapshot", { headers: CACHEABLE });

function setup(mode: string | null, snapshotHandler: (req: Request) => Response = fromSnapshot) {
	const frontend = { fetch: vi.fn(async (_req: Request) => new Response("fra frontend", { headers: CACHEABLE })) };
	const snapshot = { fetch: vi.fn(async (req: Request) => snapshotHandler(req)) };
	const env = { FRONTEND: frontend, SNAPSHOT: snapshot, FALLBACK_KV: fakeKv(mode) } as unknown as Env;
	return { env, frontend, snapshot };
}

async function get(env: Env, path: string, init: RequestInit = {}) {
	const ctx = createExecutionContext();
	const response = await worker.fetch(new Request(`https://ki.norge.no${path}`, init), env, ctx);
	await waitOnExecutionContext(ctx);
	return response;
}

beforeEach(() => resetFallbackSwitch());

describe("fallback mode", () => {
	it("sends cache misses to the snapshot when fallback:mode is on", async () => {
		const { env, frontend, snapshot } = setup("on");

		const response = await get(env, "/fallback-1");

		expect(await response.text()).toBe("fra snapshot");
		expect(snapshot.fetch).toHaveBeenCalledTimes(1);
		expect(frontend.fetch).not.toHaveBeenCalled();
	});

	it("serves cached pages from the cache, and caches snapshot responses like the frontend's", async () => {
		const { env, snapshot } = setup("on");

		await get(env, "/fallback-2");
		const second = await get(env, "/fallback-2");

		expect(await second.text()).toBe("fra snapshot");
		expect(snapshot.fetch).toHaveBeenCalledTimes(1);
	});

	it("uses the frontend when fallback:mode is off or missing", async () => {
		for (const mode of ["off", null]) {
			resetFallbackSwitch();
			const { env, frontend, snapshot } = setup(mode);

			expect(await (await get(env, `/fallback-off-${mode}`)).text()).toBe("fra frontend");
			expect(frontend.fetch).toHaveBeenCalledTimes(1);
			expect(snapshot.fetch).not.toHaveBeenCalled();
		}
	});

	it("always sends /api/ and /health to the frontend, so health checks show the real state", async () => {
		const { env, frontend, snapshot } = setup("on");

		await get(env, "/health");
		await get(env, "/api/health");

		expect(frontend.fetch).toHaveBeenCalledTimes(2);
		expect(snapshot.fetch).not.toHaveBeenCalled();
	});

	it("sends posts and preview requests to the frontend", async () => {
		const { env, frontend, snapshot } = setup("on");

		await get(env, "/api/search", { method: "POST", body: "{}" });
		await get(env, "/artikler", { headers: { Cookie: "preview=hemmelig" } });

		expect(frontend.fetch).toHaveBeenCalledTimes(2);
		expect(snapshot.fetch).not.toHaveBeenCalled();
	});

	it("fetches a build file from the frontend when the snapshot does not have it", async () => {
		const { env, frontend } = setup("on", () => new Response("fant ikke", { status: 404 }));

		expect(await (await get(env, "/_astro/ny.abc123.css")).text()).toBe("fra frontend");
		expect(await (await get(env, "/manifest.webmanifest")).text()).toBe("fra frontend");
		expect(frontend.fetch).toHaveBeenCalledTimes(2);
	});

	it("keeps the snapshot's 404 for pages and media", async () => {
		const { env, frontend } = setup("on", () => new Response("fant ikke", { status: 404 }));

		expect((await get(env, "/finnes-ikke")).status).toBe(404);
		expect((await get(env, "/media/abc/borte.png")).status).toBe(404);
		expect(frontend.fetch).not.toHaveBeenCalled();
	});

	it("removes the link label before the snapshot sees the address", async () => {
		const { env, snapshot } = setup("on");

		await get(env, "/fallback-3?fra=meny");

		expect(new URL((snapshot.fetch.mock.calls[0][0] as Request).url).search).toBe("");
	});
});

describe("isFallbackOn", () => {
	it("is off without the bindings", async () => {
		expect(await isFallbackOn({})).toBe(false);
		expect(await isFallbackOn({ FALLBACK_KV: fakeKv("on") })).toBe(false);
	});

	it("reads KV at most every 15 seconds per isolate", async () => {
		const kv = fakeKv("on");
		const env = { SNAPSHOT: {} as Fetcher, FALLBACK_KV: kv };

		expect(await isFallbackOn(env, 0)).toBe(true);
		expect(await isFallbackOn(env, 14_000)).toBe(true);
		expect(kv.get).toHaveBeenCalledTimes(1);
		await isFallbackOn(env, 16_000);
		expect(kv.get).toHaveBeenCalledTimes(2);
	});

	it("stays in normal mode when KV fails", async () => {
		const env = { SNAPSHOT: {} as Fetcher, FALLBACK_KV: fakeKv("on", true) };
		expect(await isFallbackOn(env)).toBe(false);
	});
});
