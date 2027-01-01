import { availableParallelism } from "node:os";
import { join } from "node:path";
import setupWorkers, {
	startWorker,
} from "../src/tests/e2e/support/worker-servers";
import { waitUntil } from "../src/tests/e2e/support/wait";
import startEmbeddings from "../src/tests/e2e/support/embedding-server";
import { defaultAppWorkers, readE2eSelection } from "./e2e-arguments";

const mode = process.env.E2E_MODE;
const args = process.argv.slice(2);
const { listOnly, projects, withoutProjects, files } = readE2eSelection(args);
const flags: string[] = [];
let workers =
	mode === "production"
		? defaultAppWorkers(mode, args, availableParallelism())
		: 1;
for (let i = 0; i < withoutProjects.length; i++) {
	const arg = withoutProjects[i];
	if (arg === "--list") continue;
	const [key, value] = arg.split(/=(.*)/s);
	if (
		[
			"--workers",
			"-j",
			"--global-timeout",
			"--max-duration",
			"--reporter",
			"--retries",
			"--output",
		].includes(key)
	) {
		const option = value ?? withoutProjects[++i];
		if (!option) throw Error("Missing value for " + key);
		if (listOnly) continue;
		if (key === "--workers" || key === "-j") {
			if (mode === "components") flags.push("--workers", option);
			else workers = Number(option);
		} else
			flags.push(key === "--global-timeout" ? "--max-duration" : key, option);
		continue;
	}
	flags.push(arg === "-g" ? "--grep" : arg === "-G" ? "--grep-invert" : arg);
}
if (process.env.E2E_DEV_SMOKE === "1") flags.push("--grep", "@dev-smoke");
if (projects.length) {
	process.env.E2E_MATRIX = "1";
	flags.push("--target", projects.join(","));
}
if (!Number.isSafeInteger(workers) || workers < 1)
	throw Error("Expected positive worker count");
if (
	mode === "dev" ||
	listOnly ||
	flags.some((arg) => /^--(?:shard|output)(=|$)/.test(arg))
)
	workers = 1;
const stops: (() => Promise<void>)[] = [];
async function startGallery() {
	const port = process.env.E2E_GALLERY_PORT!;
	const service = Bun.spawn(
		[
			process.execPath,
			"x",
			"vite",
			"dev",
			"--config",
			"src/tests/e2e/ui-gallery/vite.config.ts",
			"--host",
			"127.0.0.1",
			"--port",
			port,
			"--strictPort",
		],
		{ stdout: "inherit", stderr: "inherit" },
	);
	stops.push(async () => {
		service.kill();
		await service.exited;
	});
	await waitUntil(
		async () => {
			if (service.exitCode !== null) throw Error("Gallery exited");
			return fetch("http://127.0.0.1:" + port).then(
				(r) => r.ok,
				() => false,
			);
		},
		120000,
		"Gallery not ready",
	);
}
async function run(index: number) {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		E2E_TELEMETRY_DISABLED: "1",
	};
	const selected = [...flags];
	if (workers > 1) {
		// One serial e2e shard per media tree and database. Never share a writeable fixture.
		env.E2E_PORT = process.env.E2E_WORKER_PORTS!.split(",")[index];
		if (index) {
			// A narrow filter can leave trailing shards empty. Shard 1 must still
			// select a test, so a misspelled file or grep fails the command.
			selected.push("--pass-with-no-tests");
			env.E2E_RUNTIME_DIR = join(
				process.env.E2E_RUNTIME_DIR!,
				`worker-${index}`,
			);
		}
		selected.push(
			"--shard",
			`${index + 1}/${workers}`,
			"--output",
			`test-results/production/worker-${index}`,
		);
	}
	const child = Bun.spawn(
		[
			process.execPath,
			"run",
			"e2e",
			listOnly ? "list" : "run",
			"--config",
			"e2e.app.config.ts",
			...selected,
		],
		{ env, stdout: "inherit", stderr: "inherit" },
	);
	return child.exited;
}
try {
	if (!listOnly) {
		if (mode === "components") await startGallery();
		else {
			stops.push(await startWorker(process.env.E2E_PORT!));
			if (workers > 1) {
				const stop = await setupWorkers({ workers, metadata: {} });
				if (stop) stops.push(stop);
			}
			if (
				!files.length ||
				files.some((f) => /embedding-search|video-ai/.test(f))
			)
				stops.push(await startEmbeddings());
		}
	}
	const results = await Promise.all(
		Array.from({ length: workers }, (_, i) => run(i)),
	);
	process.exitCode = results.find((code) => code !== 0) ?? 0;
} finally {
	for (const stop of stops.reverse()) await stop();
}
