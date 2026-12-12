import { availableParallelism } from "node:os";
import { join, matchesGlob } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { E2E_RECORDING } from "./scripts/e2e-recording";
import {
	defaultAppWorkers,
	readPlaywrightSelection,
} from "./scripts/e2e-arguments";

type E2eMode = "dev" | "production";

function getE2eMode(): E2eMode {
	const mode = process.env.E2E_MODE;
	if (mode === "dev" || mode === "production") {
		return mode;
	}
	throw new Error(
		"E2E_MODE must be set to dev or production. Use bun run test:e2e.",
	);
}

function getEnvironment(): Record<string, string> {
	return Object.fromEntries(
		Object.entries(process.env).flatMap(([key, value]) =>
			value === undefined ? [] : [[key, value]],
		),
	);
}

const mode = getE2eMode();
const runtimeDir = process.env.E2E_RUNTIME_DIR;
const port = process.env.E2E_PORT;
const tauriPort = process.env.E2E_TAURI_PORT;

if (!(runtimeDir && port)) {
	throw new Error(
		"E2E_RUNTIME_DIR and E2E_PORT must be set by the isolated E2E runner.",
	);
}

const baseURL = `http://127.0.0.1:${port}`;
const tauriBaseURL = tauriPort ? `http://127.0.0.1:${tauriPort}` : undefined;
const resolvedTauriBaseURL = tauriBaseURL ?? baseURL;
const tauriSpecs = [
	"tauri-migration.spec.ts",
	"search-workspace.spec.ts",
	"danbooru.responsive.spec.ts",
	"pixiv.responsive.spec.ts",
];

const { projects, files } = readPlaywrightSelection(process.argv.slice(3));
// An explicit project is also a way to reproduce a case at any supported
// width. In normal runs add only widths that exercise a different behavior.
// A project grep replaces the global smoke filter, so never combine them.
const devSmoke = process.env.E2E_DEV_SMOKE === "1";
const fullMatrix =
	devSmoke || process.env.E2E_MATRIX === "1" || projects.length > 0;

function includesSpec(specs: string[]): boolean {
	return (
		!files.length ||
		files.some((filter) => {
			// Positional filters are regular expressions, including partial file names.
			// Only skip the fixture for simple spec paths we can rule out.
			const file = /^([\w./-]+\.spec\.ts)(?::\d+(?::\d+)?)?$/i.exec(
				filter,
			)?.[1];
			if (!file) return true;
			const pattern = new RegExp(file, "i");
			return specs.some((spec) =>
				pattern.test(join(import.meta.dirname, "src/tests/e2e", spec)),
			);
		})
	);
}

const shouldStartTauriFixture =
	(!projects.length ||
		projects.some((name) => matchesGlob("tauri", name.toLowerCase()))) &&
	includesSpec(tauriSpecs);
const shareEmbeddings =
	!devSmoke &&
	process.env.E2E_FRESH !== "1" &&
	!(projects.length === 1 && /^[\w-]+$/.test(projects[0])) &&
	(fullMatrix || includesSpec(["video-ai.spec.ts"])) &&
	includesSpec(["embedding-search.responsive.spec.ts"]);

if (shouldStartTauriFixture && !tauriBaseURL) {
	throw new Error(
		"E2E_TAURI_PORT must be set when running the Tauri E2E fixture.",
	);
}

export default defineConfig({
	globalSetup: [
		"./src/tests/e2e/support/worker-servers.ts",
		...(shareEmbeddings ? ["./src/tests/e2e/support/embedding-server.ts"] : []),
	],
	grep: devSmoke ? /@dev-smoke/ : undefined,
	testDir: "./src/tests/e2e",
	testIgnore: ["**/*.gallery.spec.ts"],
	fullyParallel: false,
	forbidOnly: true,
	retries: 0,
	// Web workers serve the same build with independent databases and media.
	workers: defaultAppWorkers(
		mode,
		process.argv.slice(3),
		availableParallelism(),
	),
	metadata: { hasTauriServer: shouldStartTauriFixture },
	timeout: 120_000,
	expect: {
		timeout: 15_000,
	},
	outputDir: `test-results/${mode}`,
	reporter: [
		["line"],
		["html", { open: "never", outputFolder: `playwright-report/${mode}` }],
		["json", { outputFile: `test-results/${mode}/results.json` }],
	],
	use: {
		baseURL,
		trace: E2E_RECORDING,
		screenshot: "only-on-failure",
		video: E2E_RECORDING,
		actionTimeout: 10_000,
		// The first dev navigation also compiles Vite's isolated SSR and client graph.
		navigationTimeout: mode === "dev" ? 90_000 : 30_000,
	},
	projects: [
		{
			name: "tauri",
			// The SPA is built with a single API origin.
			workers: 1,
			testMatch: tauriSpecs.map((spec) => `**/${spec}`),
			grep:
				fullMatrix || process.env.E2E_FULL_TAURI === "1"
					? undefined
					: /tauri-migration\.spec\.ts|search-workspace\.spec\.ts|@tauri\b/,
			use: {
				...devices["Desktop Chrome"],
				reducedMotion: "reduce",
				baseURL: resolvedTauriBaseURL,
				viewport: { width: 1600, height: 900 },
			},
		},
		{
			name: "desktop",
			testIgnore: [
				"**/*.responsive.spec.ts",
				"**/tauri-migration.spec.ts",
				"**/*.gallery.spec.ts",
			],
			use: {
				...devices["Desktop Chrome"],
				reducedMotion: "reduce",
				viewport: { width: 1440, height: 900 },
			},
		},
		{
			name: "responsive-desktop",
			grepInvert: /@mobile-only/,
			testMatch: "**/*.responsive.spec.ts",
			use: {
				...devices["Desktop Chrome"],
				reducedMotion: "reduce",
				viewport: { width: 1440, height: 900 },
			},
		},
		{
			name: "responsive-320",
			grep: fullMatrix ? undefined : /@320\b/,
			grepInvert: /@desktop-only/,
			testMatch: "**/*.responsive.spec.ts",
			use: {
				...devices["Pixel 5"],
				viewport: { width: 320, height: 720 },
				isMobile: true,
				hasTouch: true,
			},
		},
		{
			name: "responsive-390",
			grep: fullMatrix ? undefined : /@(?:390|mobile-only)\b/,
			grepInvert: /@desktop-only/,
			testMatch: "**/*.responsive.spec.ts",
			use: {
				...devices["Pixel 5"],
				viewport: { width: 390, height: 844 },
				deviceScaleFactor: 3,
				isMobile: true,
				hasTouch: true,
			},
		},
		{
			name: "responsive-768",
			grep: fullMatrix ? undefined : /@768\b/,
			grepInvert: /@(?:desktop|mobile)-only/,
			testMatch: "**/*.responsive.spec.ts",
			use: {
				...devices["Desktop Chrome"],
				viewport: { width: 768, height: 1024 },
				hasTouch: true,
			},
		},
	],
	webServer: [
		{
			command: "bun scripts/e2e-server.ts",
			cwd: process.cwd(),
			env: {
				...getEnvironment(),
				E2E: "1",
				E2E_MODE: mode,
				E2E_PORT: port,
				E2E_BUILD_TAURI: shouldStartTauriFixture ? "1" : "0",
				E2E_RUNTIME_DIR: runtimeDir,
			},
			url: mode === "dev" ? `${baseURL}/__e2e_ready` : baseURL,
			timeout: mode === "production" ? 240_000 : 120_000,
			reuseExistingServer: false,
			gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
			stdout: "pipe",
			stderr: "pipe",
		},
		...(shouldStartTauriFixture
			? [
					{
						command:
							mode === "dev"
								? `bun x vite dev --config src/tests/e2e/tauri-app/vite.config.ts --host 127.0.0.1 --port ${tauriPort} --strictPort`
								: "bun src/tests/e2e/tauri-app/serve-production.ts",
						cwd: process.cwd(),
						env: {
							...getEnvironment(),
							E2E: "1",
							E2E_MODE: mode,
							E2E_PORT: port,
							E2E_RUNTIME_DIR: runtimeDir,
						},
						url: resolvedTauriBaseURL,
						timeout: mode === "production" ? 240_000 : 120_000,
						reuseExistingServer: false,
						gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
						stdout: "pipe" as const,
						stderr: "pipe" as const,
					},
				]
			: []),
	],
});
