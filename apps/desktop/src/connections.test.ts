import { mediaThumbnailPath, mediaContentPath } from "@solid-imager/core/http";
import { createMediaHandler } from "./media-server";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi, afterEach } from "vitest";
import { createConnections } from "./connections";

const settings = {
	schemaVersion: 1,
	activeServerId: "a",
	servers: [
		{ id: "a", name: "A", baseUrl: "https://a.example/library" },
		{ id: "b", name: "B", baseUrl: "https://b.example" },
	],
};
const roots: string[] = [];
async function setup() {
	const directory = await mkdtemp(join(tmpdir(), "imager-profiles-"));
	roots.push(directory);
	const legacy = join(directory, "settings.json");
	const restart = () => createConnections(directory, legacy);
	return { legacy, restart, ...restart() };
}
afterEach(async () => {
	vi.unstubAllGlobals();
	await Promise.all(
		roots.splice(0).map((path) => rm(path, { recursive: true, force: true })),
	);
});
it("copies only valid Tauri profiles once, preserves the original and restores selections", async () => {
	const { legacy, connection, restart } = await setup();
	const original = JSON.stringify({
		other: "private",
		serverSettings: {
			...settings,
			servers: [
				{
					...settings.servers[0],
					baseUrl: "https://a.example/library/api/rpc/?token=private#hash",
				},
				settings.servers[1],
				{ id: "bad", name: "bad", baseUrl: "https://user:password@b.example" },
			],
		},
	});
	await writeFile(legacy, original);
	expect(JSON.parse(await connection({ action: "load" }))).toEqual(settings);
	for (const activeServerId of ["b", null]) {
		const next = { ...settings, activeServerId };
		await connection({ action: "save", json: JSON.stringify(next) });
		expect(JSON.parse(await restart().connection({ action: "load" }))).toEqual(
			next,
		);
	}
	expect(await readFile(legacy, "utf8")).toEqual(original);
});
it("starts locally without a usable Tauri store and rejects unsafe URL schemes", async () => {
	const { legacy, connection } = await setup();
	await writeFile(legacy, "{");
	expect(JSON.parse(await connection({ action: "load" }))).toEqual({
		schemaVersion: 1,
		servers: [],
		activeServerId: null,
	});
	expect(await connection({ action: "connect", expected: null })).toBe("");
	await expect(
		connection({ action: "health", url: "file:///tmp/foo" }),
	).rejects.toThrow();
	await expect(
		connection({
			action: "save",
			json: JSON.stringify({
				...settings,
				servers: [{ id: "a", name: "A", baseUrl: "file:///tmp/foo" }],
			}),
		}),
	).rejects.toThrow();
});
it("pins API traffic to the selected mount and expires old media and event requests", async () => {
	const { connection, forward } = await setup();
	const upstream = vi.fn(
		async (_url: string, _init: RequestInit) =>
			new Response("bytes", {
				status: 206,
				headers: { "Content-Range": "bytes 0-4/20", "Set-Cookie": "secret" },
			}),
	);
	vi.stubGlobal("fetch", upstream);
	await connection({ action: "save", json: JSON.stringify(settings) });
	const key = await connection({
		action: "connect",
		expected: settings.servers[0],
	});
	const req = new Request(
		"http://127.0.0.1/token/remote/" + key + "/api/items?x=1",
		{ headers: { Range: "bytes=0-4", Cookie: "private" } },
	);
	const result = await forward(req, key + "/api/items");
	expect(result.status).toBe(206);
	expect(result.headers.get("content-range")).toBe("bytes 0-4/20");
	expect(result.headers.has("set-cookie")).toBe(false);
	const [url, init] = upstream.mock.calls[0];
	expect(url).toBe("https://a.example/library/api/items?x=1");
	expect(new Headers(init.headers).get("range")).toBe("bytes=0-4");
	expect(new Headers(init.headers).has("cookie")).toBe(false);
	expect(init.redirect).toBe("manual");
	await connection({
		action: "save",
		json: JSON.stringify({ ...settings, activeServerId: "b" }),
	});
	await expect(
		connection({ action: "connect", expected: settings.servers[0] }),
	).rejects.toThrow("Server selection changed");
	const next = await connection({
		action: "connect",
		expected: settings.servers[1],
	});
	expect(init.signal?.aborted).toBe(true);
	expect((await forward(req, key + "/api/items")).status).toBe(404);
	expect((await forward(req, next + "/outside")).status).toBe(404);
	expect(upstream).toHaveBeenCalledTimes(1);
});

it("blocks credentials for insecure upstreams even behind a loopback relay", async () => {
	const { connection, forward } = await setup();
	const upstream = vi.fn(async () => new Response("ok"));
	vi.stubGlobal("fetch", upstream);
	for (const protocol of ["http", "https"]) {
		await connection({
			action: "save",
			json: JSON.stringify({
				...settings,
				servers: [{ id: "a", name: "A", baseUrl: protocol + "://192.0.2.10" }],
			}),
		});
		const key = await connection({
			action: "connect",
			expected: { id: "a", baseUrl: protocol + "://192.0.2.10" },
		});
		for (const path of [
			"/api/viewer/pixiv/session",
			"/api/viewer/pixiv/session-codes",
			"/api/viewer/pixiv/%62rowser/poll",
			"/api/items",
		]) {
			const req = new Request("http://127.0.0.1/" + key + path, {
				method: "POST",
				headers:
					path === "/api/items" ? { Authorization: "Bearer fixture" } : {},
			});
			expect((await forward(req, key + path)).status).toBe(
				protocol === "http" ? 403 : 200,
			);
		}
		expect(upstream).toHaveBeenCalledTimes(protocol === "http" ? 0 : 4);
	}
});

it("keeps private remote thumbnail caching scoped to successful image requests", async () => {
	const { connection, forward } = await setup();
	await connection({ action: "save", json: JSON.stringify(settings) });
	const key = await connection({
		action: "connect",
		expected: settings.servers[0],
	});
	const handler = createMediaHandler(
		{ getContent: vi.fn(), getThumbnail: vi.fn() },
		"token",
		undefined,
		forward,
	);
	const source = crypto.randomUUID();
	const id = crypto.randomUUID();
	const thumbnail = mediaThumbnailPath(source, id, {
		size: 256,
		cacheKey: 123,
	});
	const original = mediaContentPath(source, id);
	const cache = "private, max-age=31536000, immutable";
	const read = async (
		path: string,
		policy = cache,
		status = 200,
		auth = false,
	) => {
		vi.stubGlobal(
			"fetch",
			async () =>
				new Response(null, {
					status,
					headers: { "content-type": "image/webp", "cache-control": policy },
				}),
		);
		const response = await handler(
			new Request("http://127.0.0.1/token/remote/" + key + path, {
				headers: auth ? { authorization: "Bearer example" } : {},
			}),
		);
		return response.headers.get("cache-control");
	};
	expect(await read(thumbnail)).toBe(cache);
	expect(await read(thumbnail, "private, max-age=300")).toBe(
		"private, max-age=300",
	);
	expect(await read(thumbnail, "no-store")).toBe("no-store");
	expect(await read(thumbnail, cache, 204)).toBe("no-store");
	expect(await read(thumbnail, cache, 200, true)).toBe("no-store");
	expect(await read(original)).toBe("no-store");
	expect(await read("/api/sources")).toBe("no-store");
});
