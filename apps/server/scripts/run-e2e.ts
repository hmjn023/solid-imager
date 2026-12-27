import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findAvailablePort } from "./e2e-port";
import { readPlaywrightSelection, desktopSpaSelection } from "./e2e-arguments";
import { changedFiles, selectChangedTargets } from "./e2e-changed";

type E2eMode = "dev" | "production" | "components";

const appRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const runtimeRoot = path.join(tmpdir(), "solid-imager-e2e");
const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
	console.log(`bun run test:e2e [--mode=smoke|dev|production|components|full] [Playwright options or spec]

Default: dev smoke tests, then production with representative viewports. Explicit filters run in both.
  --mode=smoke        Tagged dev smoke cases only
  --mode=dev          Dev only (all matching app tests)
  --mode=production   Production app tests only
  --mode=components   Component gallery only (no app server or DB)
  --mode=full         All matching app tests at all widths in dev and production
  --changed[=<ref>]   Affected production and component tests since ref (default HEAD)
                      With a Playwright selector, prefer production if both are affected.
  --list              List the selected tests without starting servers
  --workers=1         Run production on a single server
  E2E_MATRIX=1        Run responsive tests on every applicable viewport and client
  E2E_FRESH=1         Rebuild and use independent full-budget inference per width
  E2E_RECORD=1        Keep traces and videos on failure (default in CI)

Example: bun run test:e2e --mode=dev route-reload.spec.ts`);
	process.exit(0);
}

let requestedMode: E2eMode | "full" | "smoke" | undefined;
let changedSince: string | undefined;
const playwrightArguments: string[] = [];
for (let index = 0; index < args.length; index++) {
	const argument = args[index];
	if (argument === "--changed" || argument.startsWith("--changed=")) {
		if (changedSince) throw new Error("Specify --changed once");
		changedSince = argument === "--changed" ? "HEAD" : argument.slice(10);
		if (!changedSince) throw new Error("Expected a Git ref after --changed=");
	} else if (argument === "--mode" || argument.startsWith("--mode=")) {
		const mode = argument === "--mode" ? args[++index] : argument.slice(7);
		if (
			mode !== "smoke" &&
			mode !== "dev" &&
			mode !== "production" &&
			mode !== "components" &&
			mode !== "full"
		) {
			throw new Error(
				"--mode must be smoke, dev, production, components, or full",
			);
		}
		if (requestedMode) throw new Error("Specify --mode once");
		requestedMode = mode;
	} else {
		playwrightArguments.push(argument);
	}
}
// Accept the package-script separator before a spec or Playwright options.
if (playwrightArguments[0] === "--") playwrightArguments.shift();
const selection = readPlaywrightSelection(playwrightArguments);
const { hasSelection, listOnly, files } = selection;
if (changedSince && files.length) {
	throw new Error("Use --changed[=<ref>] or explicit spec paths separately");
}
const targets = changedSince
	? selectChangedTargets(changedFiles(changedSince))
	: undefined;

async function createEnvironment(
	mode: E2eMode,
	runtimeDir: string,
): Promise<Record<string, string>> {
	const inherited = Object.fromEntries(
		Object.entries(process.env).flatMap(([key, value]) =>
			value === undefined ? [] : [[key, value]],
		),
	);
	const portNames =
		mode === "components"
			? ["E2E_GALLERY_PORT"]
			: [
					"E2E_PORT",
					"E2E_HMR_PORT",
					"E2E_DESKTOP_SPA_PORT",
					"E2E_DESKTOP_SPA_HMR_PORT",
				];
	// Playwright collects specs without launching webServer in list mode.
	const ports = await Promise.all(
		portNames.map(
			async (name) =>
				[name, listOnly ? "0" : await findAvailablePort()] as const,
		),
	);
	return {
		...inherited,
		E2E_MODE: mode,
		E2E_FULL_DESKTOP_SPA: targets?.fullDesktopSpa ? "1" : "0",
		E2E_MATRIX:
			requestedMode === "full" || inherited.E2E_MATRIX === "1" ? "1" : "0",
		// Only the current Playwright setup may assign replicas to workers.
		E2E_WORKER_PORTS: "",
		E2E_EMBEDDING_URL: "",
		...Object.fromEntries(ports),
		E2E_RUNTIME_DIR: runtimeDir,
	};
}

async function runMode(
	mode: E2eMode,
	devSmoke: boolean,
	args: string[],
): Promise<void> {
	const runtimeDir = path.join(runtimeRoot, `${mode}-${randomUUID()}`);
	const environment = await createEnvironment(mode, runtimeDir);
	console.error(`E2E ${mode}${devSmoke ? " (@dev-smoke)" : ""}`, ...args);
	const childProcess = Bun.spawn(
		[
			process.execPath,
			"run",
			"playwright",
			"test",
			...(mode === "components"
				? ["--config=playwright.components.config.ts"]
				: []),
			...args,
		],
		{
			cwd: appRoot,
			env: { ...environment, E2E_DEV_SMOKE: devSmoke ? "1" : "0" },
			stdout: "inherit",
			stderr: "inherit",
			stdin: "inherit",
		},
	);
	const exitCode = await childProcess.exited;
	if (exitCode !== 0) {
		if (mode === "components") {
			console.error(
				"Component tests failed. See test-results/components and playwright-report/components.",
			);
		} else {
			console.error(`E2E ${mode} failed. Runtime data kept at ${runtimeDir}`);
			console.error(`Server/build log: ${path.join(runtimeDir, "server.log")}`);
			if (mode === "production") {
				console.error(
					`Replica logs: ${path.join(runtimeDir, "worker-*", "server.log")}`,
				);
			}
		}
		process.exitCode = exitCode;
		return;
	}
	await rm(runtimeDir, { recursive: true, force: true });
}

function selectedModes(): E2eMode[] {
	if (requestedMode === "smoke") return ["dev"];
	if (requestedMode === "full") return ["dev", "production"];
	if (requestedMode) return [requestedMode];
	if (!targets) return ["dev", "production"];
	// A project or grep filter for the app may not exist in the gallery's
	// separate Playwright config. Use --mode=components to target it explicitly.
	if (hasSelection && targets.app.length) return ["production"];
	return ["components", "production"];
}

let ran = false;
for (const mode of selectedModes()) {
	const target = mode === "components" ? targets?.components : targets?.app;
	if (Array.isArray(target) && !target.length) continue;
	const selected =
		target === "desktop-spa"
			? desktopSpaSelection(selection)
			: Array.isArray(target) && requestedMode !== "smoke"
				? [...target, ...playwrightArguments]
				: playwrightArguments;
	if (!selected) continue;
	ran = true;
	await runMode(
		mode,
		requestedMode === "smoke" ||
			(!requestedMode && mode === "dev" && !hasSelection),
		selected,
	);
	if (process.exitCode) {
		break;
	}
}
if (!ran)
	console.error(
		`No E2E tests affected in the requested modes since ${changedSince}.`,
	);
