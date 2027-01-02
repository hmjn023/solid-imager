import { selectShard } from "./scripts/e2e-shards";
import { readdirSync } from "node:fs";
import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";
import { E2E_RECORDING } from "./scripts/e2e-recording";
const mode = process.env.E2E_MODE;
const components = mode === "components";
const port = components ? process.env.E2E_GALLERY_PORT : process.env.E2E_PORT;
if (!port) throw Error("Run bun run test:e2e");
const app = {
	url: `http://127.0.0.1:${port}`,
	permissions: { "clipboard-read": "grant", "clipboard-write": "grant" },
} as const;
const engine = (
	width = 1440,
	height = 900,
	touchscreen = false,
	deviceScaleFactor = 1,
) =>
	web({
		app,
		viewport: { width, height },
		touchscreen,
		deviceScaleFactor,
		reducedMotion: touchscreen ? "no-preference" : "reduce",
		webMcp: true,
	});
const full =
	process.env.E2E_MATRIX === "1" || process.env.E2E_DEV_SMOKE === "1";
const filesFor = selectShard(
	readdirSync("src/tests/e2e")
		.filter(
			(file) => file.endsWith(".spec.ts") && !file.endsWith(".gallery.spec.ts"),
		)
		.sort(),
	[
		"desktop",
		"responsive-desktop",
		"responsive-320",
		"responsive-390",
		"responsive-768",
	],
	components ? undefined : process.env.E2E_TIMED_SHARD,
);
const testsFor = (target: string) =>
	filesFor(target).map((file) => "src/tests/e2e/" + file);
export default defineConfig({
	output: `test-results/${mode}`,
	workers: components ? 2 : 1,
	timeout: 120000,
	expect: { timeout: 15000 },
	actionTimeout: mode === "dev" ? 90000 : 15000,
	retries: 0,
	trace: E2E_RECORDING,
	video: E2E_RECORDING,
	targets: components
		? [
				{
					name: "desktop",
					tests: "src/tests/e2e/*.gallery.spec.ts",
					engine: engine(),
				},
			]
		: [
				{
					name: "desktop",
					tests: testsFor("desktop"),
					engine: engine(),
				},
				{
					name: "responsive-desktop",
					tests: testsFor("responsive-desktop"),
					engine: engine(),
					grepInvert: /@mobile-only/,
				},
				{
					name: "responsive-320",
					tests: testsFor("responsive-320"),
					engine: engine(320, 720, true, 2.75),
					grep: full ? undefined : /@320\b/,
					grepInvert: /@desktop-only/,
				},
				{
					name: "responsive-390",
					tests: testsFor("responsive-390"),
					engine: engine(390, 844, true, 3),
					grep: full ? undefined : /@(?:390|mobile-only)\b/,
					grepInvert: /@desktop-only/,
				},
				{
					name: "responsive-768",
					tests: testsFor("responsive-768"),
					engine: engine(768, 1024, true),
					grep: full ? undefined : /@768\b/,
					grepInvert: /@(?:desktop|mobile)-only/,
				},
			].filter((target) => target.tests.length > 0),
});
