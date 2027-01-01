import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWorker } from "../src/tests/e2e/support/worker-servers";
import { findAvailablePort } from "./e2e-port";
import { reviewScreens } from "./ui-review";
import { selectedViewports } from "./ui-review-scenes";

const args = process.argv.slice(2);
const ai = args.includes("--ai");
if (args.some((arg) => arg !== "--ai"))
	throw new Error("Usage: bun run review:ui [--ai]");
const model = ai ? process.env.UI_REVIEW_MODEL : undefined;
if (ai && (!model || !process.env.AI_GATEWAY_API_KEY)) {
	throw new Error(
		"Set UI_REVIEW_MODEL and AI_GATEWAY_API_KEY or omit --ai to capture locally.",
	);
}

const id = crypto.randomUUID();
const directory = join("test-results", "ui-review", id);

await mkdir(directory, { recursive: true });
console.log("UI review", directory);
process.env.E2E_MODE = "production";
// Tag edits persist across browser contexts. Give every target a fresh fixture
// even when another target failed before restoring its tags.
process.env.UI_REVIEW_FIXTURE = "1";
const failures: number[] = [];
for (const { width } of selectedViewports()) {
	const runtime = join(
		tmpdir(),
		"solid-imager-e2e",
		`production-${id}-${width}`,
	);
	process.env.E2E_RUNTIME_DIR = runtime;
	let stop: Awaited<ReturnType<typeof startWorker>> | undefined;
	try {
		process.env.E2E_HMR_PORT = await findAvailablePort();
		const port = await findAvailablePort();
		stop = await startWorker(port);
		const child = Bun.spawn(
			[
				process.execPath,
				"run",
				"e2e",
				"run",
				"--config",
				"e2e.review.config.ts",
			],
			{
				env: {
					...process.env,
					E2E_TELEMETRY_DISABLED: "1",
					UI_REVIEW_PORT: port,
					UI_REVIEW_WIDTH: String(width),
					UI_REVIEW_DIR: directory,
				},
				stdout: "inherit",
				stderr: "inherit",
			},
		);
		if (await child.exited) failures.push(width);
	} finally {
		await stop?.();
		await rm(runtime, { recursive: true, force: true });
	}
}
if (failures.length)
	throw Error(
		`Capture failed for ${failures.join(", ")}. See ${directory}/e2e`,
	);
if (await reviewScreens(directory, model)) process.exitCode = 1;

const issues = Bun.file(join(directory, "layout-issues.jsonl"));
if (await issues.exists()) {
	console.warn("Layout findings:", issues.name, await issues.text());
	if (process.env.UI_REVIEW_STRICT_LAYOUT === "1") process.exitCode = 1;
}
