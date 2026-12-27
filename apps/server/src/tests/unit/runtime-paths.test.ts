import { homedir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	resolveConfigPath,
	resolvePgliteDirectory,
	resolveThumbnailDirectory,
} from "@solid-imager/backend/runtime-paths";

beforeEach(() => {
	vi.stubGlobal("Bun", { isStandaloneExecutable: true });
	for (const key of [
		"CONFIG_PATH",
		"SOLID_IMAGER_HOME",
		"XDG_DATA_HOME",
		"XDG_CACHE_HOME",
		"PGLITE_DATA_DIR",
	])
		vi.stubEnv(key, undefined);
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

it.each([undefined, "", "relative"])(
	"falls back to home for invalid XDG roots (%s)",
	(value) => {
		vi.stubEnv("XDG_DATA_HOME", value);
		vi.stubEnv("XDG_CACHE_HOME", value);
		expect(resolvePgliteDirectory()).toBe(
			path.join(homedir(), ".local/share/solid-imager/pglite"),
		);
		expect(resolveThumbnailDirectory(".cache/thumbnails")).toBe(
			path.join(homedir(), ".cache/solid-imager/thumbnails"),
		);
	},
);

it("resolves relative paths against independent XDG roots", () => {
	const data = path.resolve("data");
	const cache = path.resolve("cache");
	vi.stubEnv("XDG_DATA_HOME", data);
	vi.stubEnv("XDG_CACHE_HOME", cache);
	expect(resolvePgliteDirectory()).toBe(path.join(data, "solid-imager/pglite"));
	vi.stubEnv("PGLITE_DATA_DIR", "other-db");
	expect(resolvePgliteDirectory()).toBe(
		path.join(data, "solid-imager/other-db"),
	);
	expect(resolveThumbnailDirectory("other-cache")).toBe(
		path.join(cache, "solid-imager/other-cache"),
	);
});

it("respects explicit locations and memory databases", () => {
	const dir = path.resolve("custom");
	vi.stubEnv("PGLITE_DATA_DIR", dir);
	expect(resolvePgliteDirectory()).toBe(dir);
	expect(resolveThumbnailDirectory(dir)).toBe(dir);
	vi.stubEnv("PGLITE_DATA_DIR", "memory://");
	expect(resolvePgliteDirectory()).toBe("memory://");
});

it("keeps the existing container volume layout", () => {
	const root = path.resolve("app/apps/server");
	vi.stubEnv("SOLID_IMAGER_HOME", root);
	expect(resolveConfigPath()).toBe(path.join(root, "config.json"));
	expect(resolvePgliteDirectory()).toBe(path.join(root, ".data/pglite"));
	expect(resolveThumbnailDirectory(".cache/thumbnails")).toBe(
		path.join(root, ".cache/thumbnails"),
	);
});

it("keeps workspace paths outside standalone builds", () => {
	vi.stubGlobal("Bun", { isStandaloneExecutable: false });
	expect(resolvePgliteDirectory()).toBe(path.resolve(".data/pglite"));
	expect(resolveThumbnailDirectory(".cache/thumbnails")).toBe(
		".cache/thumbnails",
	);
});
