import {
	resolveConfigPath,
	resolveThumbnailDirectory,
} from "@solid-imager/backend/runtime-paths";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { migrateDesktopConfig } from "./config";

let root: string;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "desktop-config-"));
	vi.stubEnv("SOLID_IMAGER_DESKTOP_ORIGIN", "http://127.0.0.1:43182");
	vi.stubEnv("CONFIG_PATH", undefined);
	vi.stubEnv("SOLID_IMAGER_HOME", undefined);
	vi.stubEnv("XDG_CONFIG_HOME", join(root, ".config"));
	vi.stubEnv("XDG_CACHE_HOME", join(root, ".cache"));
	await writeFile(join(root, "config.json"), '{"legacy":true}');
});
afterEach(async () => {
	vi.unstubAllEnvs();
	await rm(root, { recursive: true, force: true });
});

it("shares standalone paths and copies legacy settings without replacing a server config", async () => {
	const path = join(root, ".config/solid-imager/config.json");
	expect(resolveConfigPath()).toBe(path);
	expect(resolveThumbnailDirectory(".cache/thumbnails")).toBe(
		join(root, ".cache/solid-imager/thumbnails"),
	);
	await migrateDesktopConfig(root);
	expect(await readFile(path, "utf8")).toBe('{"legacy":true}');
	await writeFile(path, '{"server":true}');
	await migrateDesktopConfig(root);
	expect(await readFile(path, "utf8")).toBe('{"server":true}');
	expect(await readFile(join(root, "config.json"), "utf8")).toBe(
		'{"legacy":true}',
	);
});

it.each(["CONFIG_PATH", "SOLID_IMAGER_HOME"])(
	"does not seed an explicit %s from a different instance",
	async (key) => {
		const dir = join(root, "other");
		const path = join(dir, "config.json");
		vi.stubEnv(key, key === "CONFIG_PATH" ? path : dir);
		expect(resolveConfigPath()).toBe(path);
		await migrateDesktopConfig(root);
		await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
	},
);
