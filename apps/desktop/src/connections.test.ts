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
	expect(await connection({ action: "connect" })).toBe("");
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
	const key = await connection({ action: "connect" });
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
	const next = await connection({ action: "connect" });
	expect(init.signal?.aborted).toBe(true);
	expect((await forward(req, key + "/api/items")).status).toBe(404);
	expect((await forward(req, next + "/outside")).status).toBe(404);
	expect(upstream).toHaveBeenCalledTimes(1);
});
