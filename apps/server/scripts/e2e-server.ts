import { appendFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureProductionBuild } from "./e2e-build-cache";
import {
	assertSafeRuntimeDir,
	prepareRuntimeDirectory,
	seedMediaFixtures,
} from "./isolated-runtime";
import { getE2eRuntimeDir } from "../src/tests/e2e/support/fixture";

type E2eMode = "dev" | "production";

const appRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const allowedRuntimeRoot = path.join(tmpdir(), "solid-imager-e2e");
const bunPreloadPath = path.join(appRoot, "scripts/e2e-bun-preload.ts");

function getMode(): E2eMode {
	const mode = process.env.E2E_MODE;
	if (mode === "dev" || mode === "production") {
		return mode;
	}
	throw new Error("E2E_MODE must be either 'dev' or 'production'");
}

function getPort(): string {
	const port = process.env.E2E_PORT;
	if (!port) {
		throw new Error("E2E_PORT must be set by the E2E runner");
	}
	return port;
}

function serverEnvironment(
	runtimeDir: string,
	routeTreePath: string,
): Record<string, string> {
	const inherited = Object.fromEntries(
		Object.entries(process.env).flatMap(([key, value]) => {
			if (value === undefined || key.startsWith("CONFIG_")) {
				return [];
			}
			return [[key, value]];
		}),
	);
	const runtimeNodePath = [
		path.join(appRoot, "node_modules"),
		// The isolated output lives under /tmp, outside the workspace dependency
		// tree. Include hoisted packages so Bun cannot fall back to auto-install.
		path.join(appRoot, "../..", "node_modules"),
		inherited.NODE_PATH,
	]
		.filter((value): value is string => Boolean(value))
		.join(path.delimiter);
	const port = getPort();
	return {
		...inherited,
		E2E: "1",
		E2E_MODE: getMode(),
		E2E_PORT: port,
		E2E_RUNTIME_DIR: runtimeDir,
		E2E_ROUTE_TREE_PATH: routeTreePath,
		E2E_OUTPUT_DIR: path.join(buildRoot, "output"),
		API_PUBLIC_ORIGIN: "https://imager.example.test",
		DB_HOST: "pglite",
		PGLITE_DATA_DIR: path.join(runtimeDir, "pglite"),
		CONFIG_PATH: path.join(runtimeDir, "config.json"),
		CHARACTER_CLUSTERING_DIR: path.join(runtimeDir, "character-clustering"),
		NITRO_HOST: "127.0.0.1",
		NITRO_PORT: port,
		PORT: port,
		NODE_PATH: runtimeNodePath,
	};
}

async function runCommand(
	command: string[],
	environment: Record<string, string>,
): Promise<void> {
	appendFileSync(serverLogPath, `\nStarting: ${command.join(" ")}\n`);
	const childProcess = Bun.spawn(command, {
		cwd: appRoot,
		env: environment,
		stdout: "pipe",
		stderr: "pipe",
		stdin: "inherit",
	});
	const output = Promise.all([
		forwardOutput(childProcess.stdout, process.stdout),
		forwardOutput(childProcess.stderr, process.stderr),
	]);
	let shutdownRequested = false;
	let shutdownDeadline: ReturnType<typeof setTimeout> | undefined;
	const stop = () => {
		if (shutdownRequested) return;
		shutdownRequested = true;
		childProcess.kill();
		// Replica teardown also waits for this wrapper to exit. Bound the wait
		// if the runtime is stuck in native inference during shutdown.
		shutdownDeadline = setTimeout(() => childProcess.kill("SIGKILL"), 8_000);
	};
	process.once("SIGINT", stop);
	process.once("SIGTERM", stop);
	const exitCode = await childProcess.exited;
	clearTimeout(shutdownDeadline);
	await output;
	process.off("SIGINT", stop);
	process.off("SIGTERM", stop);
	appendFileSync(
		serverLogPath,
		`Exited: ${exitCode} (shutdown requested: ${shutdownRequested})\n`,
	);
	if (exitCode !== 0 && !shutdownRequested) {
		throw new Error(
			`Command failed with exit code ${exitCode}: ${command.join(" ")}`,
		);
	}
	if (shutdownRequested) process.exit(exitCode);
}

async function forwardOutput(
	stream: ReadableStream<Uint8Array>,
	destination: NodeJS.WriteStream,
): Promise<void> {
	for await (const chunk of stream) {
		appendFileSync(serverLogPath, chunk);
		destination.write(chunk);
	}
}

async function startServer(
	mode: E2eMode,
	environment: Record<string, string>,
): Promise<void> {
	const outputDir = environment.E2E_OUTPUT_DIR;
	if (!outputDir) {
		throw new Error("E2E_OUTPUT_DIR must be set by the E2E runner");
	}
	// Only start concurrent writes after the isolated directory has been
	// created. The database, Tauri and Nitro each have separate output paths.
	const preparation = [seedMediaFixtures(environment.E2E_RUNTIME_DIR)];
	if (mode === "production" && !replica) {
		if (environment.E2E_BUILD_TAURI === "1") {
			preparation.push(
				runCommand(
					[
						process.execPath,
						"x",
						"vite",
						"build",
						"--config",
						"src/tests/e2e/tauri-app/vite.config.ts",
					],
					environment,
				),
			);
		}
		preparation.push(
			ensureProductionBuild({
				appRoot,
				outputDir,
				environment,
				build: () =>
					runCommand([process.execPath, "run", "build"], environment),
			}),
		);
	}
	// Reap both build processes even if one fails.
	const results = await Promise.allSettled(preparation);
	for (const result of results) {
		if (result.status === "rejected") throw result.reason;
	}

	await runCommand(
		mode === "dev"
			? [
					process.execPath,
					"--bun",
					`--preload=${bunPreloadPath}`,
					"run",
					"vite",
					"dev",
				]
			: [
					process.execPath,
					`--preload=${bunPreloadPath}`,
					path.join(outputDir, "server", "index.mjs"),
				],
		environment,
	);
}

const mode = getMode();
const buildRoot = getE2eRuntimeDir();
const replica = process.argv[2];
if (replica && (mode !== "production" || !/^worker-\d+$/.test(replica))) {
	throw new Error("Expected a production worker directory");
}
const runtimeDir = replica ? path.join(buildRoot, replica) : buildRoot;
assertSafeRuntimeDir(runtimeDir, allowedRuntimeRoot);
const serverLogPath = path.join(runtimeDir, "server.log");
try {
	const preparationStartedAt = new Date().toISOString();
	const { routeTreePath } = await prepareRuntimeDirectory(runtimeDir);
	appendFileSync(
		serverLogPath,
		`Preparing isolated ${mode} runtime (started ${preparationStartedAt})\n`,
	);
	await startServer(mode, serverEnvironment(runtimeDir, routeTreePath));
} catch (error) {
	try {
		mkdirSync(runtimeDir, { recursive: true });
		appendFileSync(
			serverLogPath,
			`${error instanceof Error ? error.stack : String(error)}\n`,
		);
	} catch {
		// Logging must not hide the original startup failure.
	}
	throw error;
}
