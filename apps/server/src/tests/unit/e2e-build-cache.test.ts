import {
	mkdtempSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureProductionBuild } from "../../../scripts/e2e-build-cache";

describe("production E2E server build cache", () => {
	let root: string;
	let appRoot: string;
	let outputDir: string;
	const build = vi.fn(async () => {
		write(join(outputDir, "server/index.mjs"), "bundle");
		write(join(outputDir, "public/full.css"), "styles");
	});
	function write(file: string, content: string) {
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, content);
	}
	async function run(environment: Record<string, string> = {}) {
		outputDir = join(mkdtempSync(join(root, "runtime-")), "output");
		await ensureProductionBuild({ appRoot, outputDir, environment, build });
		return outputDir;
	}

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "e2e-build-test-"));
		appRoot = join(root, "apps/server");
		write(join(appRoot, "src/index.ts"), "app");
		build.mockClear();
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	it("reuses only a verified server and public bundle across isolated runs", async () => {
		const original = await run({ NITRO_PORT: "1001" });
		write(join(original, "server/index.mjs"), "modified");
		write(join(dirname(original), "config.json"), "private");
		const restored = await run({ NITRO_PORT: "1002" });
		expect(build).toHaveBeenCalledOnce();
		expect(readFileSync(join(restored, "server/index.mjs"), "utf8")).toBe(
			"bundle",
		);
		expect(readFileSync(join(restored, "public/full.css"), "utf8")).toBe(
			"styles",
		);
		expect(readdirSync(dirname(restored))).toEqual(["output"]);
	});

	it.each([
		"apps/server/src/index.ts",
		"apps/server/vite.config.ts",
		"apps/server/.env.production.local",
		"apps/server/public/generated.json",
		"packages/ui/src/styles/theme.css",
		"node_modules/dghs-imgutils-rs/native.node",
		"bun.lock",
	])("rebuilds when %s changes", async (name) => {
		await run();
		write(join(root, name), "new");
		await run();
		expect(build).toHaveBeenCalledTimes(2);
		expect(
			readdirSync(join(appRoot, "node_modules/.cache/e2e-build")),
		).toHaveLength(1);
	});

	it("respects build environment changes and fresh builds in CI or on request", async () => {
		await run();
		await run({ CI: "1" });
		await run({ E2E_FRESH: "1" });
		await run({ VITE_EXAMPLE: "enabled" });
		expect(build).toHaveBeenCalledTimes(4);
	});

	it("recovers from a damaged cached file", async () => {
		await run();
		const cache = join(appRoot, "node_modules/.cache/e2e-build");
		write(
			join(cache, readdirSync(cache)[0], "output/public/full.css"),
			"corrupted",
		);
		const output = await run();
		expect(readFileSync(join(output, "public/full.css"), "utf8")).toBe(
			"styles",
		);
		await run();
		expect(build).toHaveBeenCalledTimes(2);
	});

	it("does not publish a bundle that links back into a runtime", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			build.mockImplementationOnce(async () => {
				write(join(outputDir, "server/source.mjs"), "bundle");
				symlinkSync("source.mjs", join(outputDir, "server/index.mjs"));
			});
			await run();
			await run();
			expect(build).toHaveBeenCalledTimes(2);
			expect(warn).toHaveBeenCalledOnce();
		} finally {
			warn.mockRestore();
		}
	});

	it("does not cache a failed build or publish a bundle while sources change", async () => {
		build.mockRejectedValueOnce(new Error("Failed"));
		await expect(run()).rejects.toThrow("Failed");
		build.mockImplementationOnce(async () => {
			write(join(outputDir, "server/index.mjs"), "inconsistent");
			write(join(appRoot, "src/index.ts"), "changed while building");
		});
		await run();
		await run();
		expect(build).toHaveBeenCalledTimes(3);
	});
});
