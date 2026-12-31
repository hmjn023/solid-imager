import { appendFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWorker } from "../src/tests/e2e/support/worker-servers";
import { findAvailablePort } from "./e2e-port";

const rounds = Number(process.argv[2] ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1)
	throw new Error("Expected a positive round count");
const root = join(tmpdir(), "solid-imager-e2e");
const runId = crypto.randomUUID();
const runtime = join(root, `production-${runId}`);
const reports = join("test-results", "media-pilot", runId);
await mkdir(reports, { recursive: true });
const timings = join(reports, "timings.csv");
await appendFile(timings, "round,runner,wall_ms,exit_code\n");
console.log("Pilot reports", reports);
process.env.E2E_MODE = "production";
process.env.E2E_HMR_PORT = await findAvailablePort();
process.env.E2E_RUNTIME_DIR = runtime;
process.env.E2E_TELEMETRY_DISABLED = "1";
const stops: (() => Promise<void>)[] = [];
try {
	for (const name of ["search", "tags"]) {
		const port = await findAvailablePort();
		stops.push(
			await startWorker(port, name === "search" ? undefined : "worker-1"),
		);
		process.env[`PILOT_${name.toUpperCase()}_PORT`] = port;
	}
	for (let round = 1; round <= rounds; round++) {
		const runner = "e2e";
		const output = join(reports, String(round), runner);
		process.env.PILOT_OUTPUT = output;
		const start = performance.now();
		const child = Bun.spawn(
			[
				process.execPath,
				"run",
				"e2e",
				"run",
				"--config",
				"e2e.media.config.ts",
			],
			{
				env: { ...process.env },
				stdout: "inherit",
				stderr: "inherit",
			},
		);
		const code = await child.exited;
		const elapsed = Math.round(performance.now() - start);
		console.log("PILOT", round, runner, elapsed, code);
		await appendFile(timings, `${round},${runner},${elapsed},${code}\n`);
		if (code) {
			process.exitCode = 1;
			// A failed edit may leave a tag assigned. Never time the next round on that state.
			break;
		}
	}
} finally {
	await Promise.all(stops.map((stop) => stop()));
	if (process.exitCode || stops.length !== 2)
		console.error("Pilot runtime", runtime);
	else await rm(runtime, { recursive: true, force: true });
}
